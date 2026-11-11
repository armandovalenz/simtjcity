// `lib/stacks/cost-stack.test.ts` — full `Template.fromStack` unit test for the
// Cost_Stack (`SimTJ-<Env>-Cost`), task 11.2.
//
// The stack carries two co-located concerns (design "Cost_Stack", Requirement 5,
// 7.1). This suite pins both for `dev` and `demo`, synthesized from the committed
// `cdk.json` context through the same `loadConfig(reader, {})` pattern as the
// other stack tests:
//
//   1. One monthly `AWS::Budgets::Budget` (`SimTJ-<Env>-Monthly`, COST / MONTHLY,
//      amount `cost.monthlyBudgetUsd`, cost filter by the `simtj:env` tag) with
//      four `NotificationsWithSubscribers`: ACTUAL at 50/80/100 % and FORECASTED
//      at 100 %, each with one EMAIL subscriber per `cost.alertEmails` (5.1, 5.2).
//   2. The Limits_Parameters: one `AWS::SSM::Parameter` (String) per
//      `LIMIT_DEFINITIONS` entry at `/simtj/<env>/limits/<name>`, value the
//      resolved default as a string. The paths are the contract the reader grants
//      in `lib/permissions.ts` are scoped against, so the expected set is driven
//      from `LIMIT_DEFINITIONS`, never hard-coded.
//   3. The Fallback_Flag at `/simtj/<env>/flags/fallbackMode` = `off`, created in
//      `demo` only — `dev` reads the literal `off` and creates no parameter (7.1).

import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';

import cdkJson from '../../cdk.json' with { type: 'json' };
import { type ContextReader, type InfraConfig, loadConfig } from '../config.js';
import { LIMIT_DEFINITIONS } from '../limits.js';
import { CostStack } from './cost-stack.js';

const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

type Env = 'dev' | 'demo';

function reader(top: Record<string, unknown>): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return COMMITTED;
      return top[key];
    },
  };
}

function configFor(env: Env): InfraConfig {
  return loadConfig(reader({ env, region: 'us-west-2' }), {});
}

function stackNameFor(env: Env): `SimTJ-${string}` {
  return `SimTJ-${env === 'dev' ? 'Dev' : 'Demo'}-Cost`;
}

function costStack(env: Env): CostStack {
  return new CostStack(new App(), stackNameFor(env), { config: configFor(env) });
}

function templateFor(env: Env): Template {
  return Template.fromStack(costStack(env));
}

/** The `Name` property of every synthesized SSM parameter in `template`. */
function parameterNames(template: Template): string[] {
  const params = template.findResources('AWS::SSM::Parameter');
  return Object.values(params).map((r) => {
    const props = (r as { Properties?: { Name?: unknown } }).Properties;
    return String(props?.Name);
  });
}

/** The EMAIL subscribers one alert address renders to. */
function emailSubscribers(env: Env): Array<{ SubscriptionType: 'EMAIL'; Address: string }> {
  return configFor(env).cost.alertEmails.map((address) => ({
    SubscriptionType: 'EMAIL',
    Address: address,
  }));
}

describe('Feature: infrastructure-security — Cost_Stack', () => {
  // ---- Stack identity ------------------------------------------------------

  it.each(['dev', 'demo'] as const)('names the stack SimTJ-<Env>-Cost in %s', (env) => {
    expect(costStack(env).stackName).toBe(stackNameFor(env));
  });

  // ---- Budget --------------------------------------------------------------

  it.each(['dev', 'demo'] as const)('synthesizes exactly one monthly budget in %s', (env) => {
    templateFor(env).resourceCountIs('AWS::Budgets::Budget', 1);
  });

  it.each(['dev', 'demo'] as const)(
    'sets the budget name, COST/MONTHLY, amount and simtj:env cost filter in %s',
    (env) => {
      const cfg = configFor(env);
      templateFor(env).hasResourceProperties('AWS::Budgets::Budget', {
        Budget: Match.objectLike({
          BudgetName: `${cfg.envPrefix}Monthly`,
          BudgetType: 'COST',
          TimeUnit: 'MONTHLY',
          BudgetLimit: { Amount: cfg.cost.monthlyBudgetUsd, Unit: 'USD' },
          CostFilters: { TagKeyValue: [`user:simtj:env$${env}`] },
        }),
      });
    },
  );

  it.each(['dev', 'demo'] as const)(
    'raises ACTUAL notifications at 50/80/100 %, each to every alert email in %s',
    (env) => {
      const subscribers = emailSubscribers(env);
      for (const threshold of [50, 80, 100]) {
        templateFor(env).hasResourceProperties('AWS::Budgets::Budget', {
          NotificationsWithSubscribers: Match.arrayWith([
            {
              Notification: {
                NotificationType: 'ACTUAL',
                ComparisonOperator: 'GREATER_THAN',
                Threshold: threshold,
                ThresholdType: 'PERCENTAGE',
              },
              Subscribers: subscribers,
            },
          ]),
        });
      }
    },
  );

  it.each(['dev', 'demo'] as const)(
    'raises a FORECASTED notification at 100 %, to every alert email in %s',
    (env) => {
      templateFor(env).hasResourceProperties('AWS::Budgets::Budget', {
        NotificationsWithSubscribers: Match.arrayWith([
          {
            Notification: {
              NotificationType: 'FORECASTED',
              ComparisonOperator: 'GREATER_THAN',
              Threshold: 100,
              ThresholdType: 'PERCENTAGE',
            },
            Subscribers: emailSubscribers(env),
          },
        ]),
      });
    },
  );

  it.each(['dev', 'demo'] as const)('creates exactly four budget notifications in %s', (env) => {
    const budgets = templateFor(env).findResources('AWS::Budgets::Budget');
    const [budget] = Object.values(budgets);
    const notifications = (budget as { Properties: { NotificationsWithSubscribers: unknown[] } })
      .Properties.NotificationsWithSubscribers;
    // ACTUAL 50/80/100 + FORECASTED 100 = 4 (5.2).
    expect(notifications).toHaveLength(4);
  });

  // ---- Limits_Parameters ---------------------------------------------------

  it.each(['dev', 'demo'] as const)(
    'creates one SSM parameter per LIMIT_DEFINITIONS entry plus the demo flag in %s',
    (env) => {
      // One String parameter per limit; `demo` adds the Fallback_Flag.
      const expected = LIMIT_DEFINITIONS.length + (env === 'demo' ? 1 : 0);
      templateFor(env).resourceCountIs('AWS::SSM::Parameter', expected);
    },
  );

  it.each(['dev', 'demo'] as const)(
    'names the Limits_Parameters EXACTLY /simtj/<env>/limits/<name> in %s (driven by LIMIT_DEFINITIONS)',
    (env) => {
      const names = parameterNames(templateFor(env));
      const limitNames = names.filter((n) => n.includes(`/simtj/${env}/limits/`));
      const expected = LIMIT_DEFINITIONS.map((d) => `/simtj/${env}/limits/${d.name}`);
      // Exact set equality against the permissions.ts path contract, both ways.
      expect(new Set(limitNames)).toEqual(new Set(expected));
      expect(limitNames).toHaveLength(LIMIT_DEFINITIONS.length);
    },
  );

  it.each(['dev', 'demo'] as const)(
    'sets each Limits_Parameter to Type String with Value the resolved default as a string in %s',
    (env) => {
      const template = templateFor(env);
      const config = configFor(env);
      for (const def of LIMIT_DEFINITIONS) {
        template.hasResourceProperties('AWS::SSM::Parameter', {
          Name: `/simtj/${env}/limits/${def.name}`,
          Type: 'String',
          // runTaskTimeoutSeconds mirrors compute.runTaskTimeoutSeconds (SR-06);
          // every other value is the default unless the context overrides it.
          Value: String(
            def.name === 'runTaskTimeoutSeconds'
              ? config.compute.runTaskTimeoutSeconds
              : def.default,
          ),
        });
      }
    },
  );
  it('deploys a context limits override instead of the default', () => {
    const config = loadConfig(
      reader({ env: 'dev', region: 'us-west-2', limits: { maxConcurrentRuns: 5 } }),
      {},
    );
    const template = Template.fromStack(new CostStack(new App(), stackNameFor('dev'), { config }));
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/dev/limits/maxConcurrentRuns',
      Value: '5',
    });
  });
  it('mirrors compute.runTaskTimeoutSeconds into the runTaskTimeoutSeconds parameter (SR-06)', () => {
    const config = loadConfig(
      reader({ env: 'dev', region: 'us-west-2', runTaskTimeoutSeconds: 3600 }),
      {},
    );
    expect(config.compute.runTaskTimeoutSeconds).toBe(3600);
    const template = Template.fromStack(new CostStack(new App(), stackNameFor('dev'), { config }));
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/dev/limits/runTaskTimeoutSeconds',
      Value: '3600',
    });
  });
  it('writes the Fargate ARM64 price parameters as decimal strings (SR-05)', () => {
    const template = templateFor('dev');
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/dev/limits/fargateArm64VcpuHourUsd',
      Value: '0.03238',
    });
    template.hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/dev/limits/fargateArm64GbHourUsd',
      Value: '0.00356',
    });
  });

  // ---- Fallback_Flag -------------------------------------------------------

  it('creates the Fallback_Flag in demo at /simtj/demo/flags/fallbackMode with value off', () => {
    templateFor('demo').hasResourceProperties('AWS::SSM::Parameter', {
      Name: '/simtj/demo/flags/fallbackMode',
      Type: 'String',
      Value: 'off',
    });
    expect(costStack('demo').fallbackFlag).toBeDefined();
  });

  it('creates no Fallback_Flag in dev', () => {
    expect(parameterNames(templateFor('dev'))).not.toContain('/simtj/dev/flags/fallbackMode');
    expect(costStack('dev').fallbackFlag).toBeUndefined();
  });

  // ---- LimitsHandle exposes ARNs on the same path convention ---------------

  it('exposes limit ARNs matching the /simtj/<env>/limits/<name> convention', () => {
    const stack = costStack('dev');
    expect(stack.limits.parameterArn('maxConcurrentRuns')).toContain(
      'parameter/simtj/dev/limits/maxConcurrentRuns',
    );
    expect(stack.limits.pathArn()).toContain('parameter/simtj/dev/limits/*');
  });
});
