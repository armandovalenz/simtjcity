// Log groups the `LogGroupAspect` created before logical IDs became path-derived.
//
// Those IDs came from a visit-order counter, so an unrelated change elsewhere in
// the app shifted them and CloudFormation re-created the same fixed-name group
// (`AWS::EarlyValidation::ResourceExistenceCheck`). The groups below are already
// deployed, so they keep the logical ID (and physical name suffix) they have in
// the deployed `SimTJ-Dev-*` stacks. Keyed by the owning function's construct
// path. New functions never need an entry: they get a hash of their path.
// Do not edit an existing entry; doing so re-creates a deployed log group.

/** A deployed log group's pinned identity. */
export interface LegacyLogGroup {
  /** The deployed CloudFormation logical ID. */
  readonly logicalId: string;
  /** The deployed physical name, when it carries a counter suffix. */
  readonly logGroupName?: string;
}

export const LEGACY_LOG_GROUPS: Readonly<Record<string, LegacyLogGroup>> = {
  'SimTJ-Dev-Auth/AWS679f53fac002430cb0da5b7982bd2287/Resource': {
    logicalId: 'LogGroupAspectLogGroup1',
  },
  'SimTJ-Dev-Realtime/AWS679f53fac002430cb0da5b7982bd2287/Resource': {
    logicalId: 'LogGroupAspectLogGroup3',
  },
  'SimTJ-Shared-CiAccess/Custom::AWSCDKOpenIdConnectProviderCustomResourceProvider/Handler': {
    logicalId: 'LogGroupAspectLogGroup6',
  },
  'SimTJ-Dev-Storage/Custom::S3AutoDeleteObjectsCustomResourceProvider/Handler': {
    logicalId: 'LogGroupAspectLogGroup0',
  },
  'SimTJ-Dev-Web/Custom::S3AutoDeleteObjectsCustomResourceProvider/Handler': {
    logicalId: 'LogGroupAspectLogGroup3',
  },
  'SimTJ-Dev-Web/Custom::CDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C/Resource': {
    logicalId: 'LogGroupAspectLogGroup4',
  },
  'SimTJ-Dev-Web/Custom::CrossRegionExportReaderCustomResourceProvider/Handler': {
    logicalId: 'LogGroupAspectLogGroup7',
    logGroupName: '/aws/lambda/SimTJ-Dev-Web-Handler-7',
  },
  'SimTJ-Dev-WebCert/Custom::CrossRegionExportWriterCustomResourceProvider/Handler': {
    logicalId: 'LogGroupAspectLogGroup12',
  },
};
