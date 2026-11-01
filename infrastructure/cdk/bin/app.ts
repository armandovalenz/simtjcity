import { App, Stack } from 'aws-cdk-lib';

// Empty CDK v2 app. Stacks are added by infrastructure-security.
// analyticsReporting: false keeps the AWS::CDK::Metadata resource out of the
// placeholder template, so it contains no resources at all.
const app = new App({ analyticsReporting: false });

// R-01 fallback: the pinned CDK CLI exits 1 on a zero-stack app ("This app
// contains no stacks"). One stack with no resources and no `env`, so synth needs
// no region and no credentials.
// remove in infrastructure-security
new Stack(app, 'ScaffoldPlaceholderStack', {
  description: 'SimTJ City repo-scaffold placeholder. Contains no resources; not for deployment.',
});

app.synth();
