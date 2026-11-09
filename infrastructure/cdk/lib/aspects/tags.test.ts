// Full construct unit tests for the TagAspect (task 7.7). The whole-app tag
// scan across every real stack is a later task; these tests pin the aspect's
// behaviour directly: the three standard tags (simtj:env, simtj:stack,
// simtj:owner-spec), the stack name as the stack tag, the shared env value for
// the CI_Access_Stack, and the nearest-ownerSpec resolution with the
// infrastructure-security platform-stack fallback (19.3).

import { App, Aspects, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { CfnBucket } from 'aws-cdk-lib/aws-s3';
import { describe, expect, it } from 'vitest';

import { OWNER_SPEC_METADATA_KEY } from '../constructs/simtj-stack.js';
import {
  DEFAULT_OWNER_SPEC,
  TAG_ENV,
  TAG_OWNER_SPEC,
  TAG_STACK,
  TagAspect,
  nearestOwnerSpec,
} from './tags.js';

/** A taggable L1 resource so we can read the resolved `Tags` property. */
function taggableResource(scope: Stack): CfnBucket {
  return new CfnBucket(scope, 'Bucket', {});
}

function tagsOf(stack: Stack): Record<string, string> {
  const template = Template.fromStack(stack);
  const resources = template.findResources('AWS::S3::Bucket');
  const resource = Object.values(resources)[0];
  const properties = (resource?.Properties ?? {}) as { Tags?: { Key: string; Value: string }[] };
  const tagList = properties.Tags ?? [];
  return Object.fromEntries(tagList.map((t) => [t.Key, t.Value]));
}

describe('TagAspect', () => {
  it('stamps env, stack and the default owner-spec on a platform stack resource', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Storage');
    taggableResource(stack);
    Aspects.of(app).add(new TagAspect({ env: 'dev' }));

    const tags = tagsOf(stack);
    expect(tags[TAG_ENV]).toBe('dev');
    expect(tags[TAG_STACK]).toBe('SimTJ-Dev-Storage');
    expect(tags[TAG_OWNER_SPEC]).toBe(DEFAULT_OWNER_SPEC);
  });

  it('uses the nearest ownerSpec metadata when present', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Simulation');
    stack.node.addMetadata(OWNER_SPEC_METADATA_KEY, 'simulation-lifecycle');
    taggableResource(stack);
    Aspects.of(app).add(new TagAspect({ env: 'dev' }));

    const tags = tagsOf(stack);
    expect(tags[TAG_OWNER_SPEC]).toBe('simulation-lifecycle');
  });

  it('tags the CI_Access_Stack with the shared env value and its stack name', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Shared-CiAccess');
    taggableResource(stack);
    Aspects.of(app).add(new TagAspect({ env: 'shared' }));

    const tags = tagsOf(stack);
    expect(tags[TAG_ENV]).toBe('shared');
    expect(tags[TAG_STACK]).toBe('SimTJ-Shared-CiAccess');
    // A platform stack with no ownerSpec still carries the fallback owner-spec.
    expect(tags[TAG_OWNER_SPEC]).toBe(DEFAULT_OWNER_SPEC);
  });

  it('stamps the demo env value on a feature stack with its ownerSpec', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Demo-Playback');
    stack.node.addMetadata(OWNER_SPEC_METADATA_KEY, '3d-playback');
    taggableResource(stack);
    Aspects.of(app).add(new TagAspect({ env: 'demo' }));

    const tags = tagsOf(stack);
    expect(tags[TAG_ENV]).toBe('demo');
    expect(tags[TAG_STACK]).toBe('SimTJ-Demo-Playback');
    expect(tags[TAG_OWNER_SPEC]).toBe('3d-playback');
  });
});

describe('nearestOwnerSpec', () => {
  it('falls back to infrastructure-security when no ancestor declares ownerSpec', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Network');
    const resource = taggableResource(stack);
    expect(nearestOwnerSpec(resource)).toBe(DEFAULT_OWNER_SPEC);
  });

  it('reads the ownerSpec recorded on an ancestor stack', () => {
    const app = new App();
    const stack = new Stack(app, 'SimTJ-Dev-Agents');
    stack.node.addMetadata(OWNER_SPEC_METADATA_KEY, 'ai-planning-agent');
    const resource = taggableResource(stack);
    expect(nearestOwnerSpec(resource)).toBe('ai-planning-agent');
  });
});
