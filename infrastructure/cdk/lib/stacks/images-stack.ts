// `lib/stacks/images-stack.ts` — the Images_Stack (`SimTJ-<Env>-Images`).
//
// Owns the three ECR repositories that hold the container images: the SUMO
// runner, the planning agent and the evaluation agent (IS-6). They live in their
// own first-deployed stack so a first deploy can create the repositories, push
// the images and read their digests BEFORE the Simulation_Stack and Agents_Stack
// (which need a pushed image) are deployed, and so a rollback or teardown of a
// dependent stack never deletes the images.
//
// Every repository has immutable tags (a digest can never be re-pointed), scan
// on push and a lifecycle rule keeping the 10 most recent images (5.13, 11.8,
// 13.1). Removal is `RETAIN` in EVERY Environment (including `dev`): the images
// must survive a rollback of the stacks that depend on them. The physical names
// are unchanged from when the repositories lived in the Simulation_Stack and
// Agents_Stack: `simtj-<env>-sumo-runner`, `simtj-<env>-planning`,
// `simtj-<env>-evaluation`.
//
// The stack grants nothing. Consumers take the repositories as typed props and
// render their own ECR-pull statements from `PERMISSIONS`, scoped to exactly
// these repository names.
import { RemovalPolicy } from 'aws-cdk-lib';
import { Repository, TagMutability, TagStatus, type IRepository } from 'aws-cdk-lib/aws-ecr';
import type { Construct } from 'constructs';
import { checkPhysicalName } from '../naming.js';
import { SimtjStack, type SimtjStackProps, type StackName } from '../constructs/simtj-stack.js';

/** The number of most-recent images each repository keeps (5.13). */
const KEEP_IMAGE_COUNT = 10;

/** The repository name suffix for each image: `simtj-<env>-<suffix>`. */
export const IMAGE_REPO_SUFFIX = {
  sumo: 'sumo-runner',
  planning: 'planning',
  evaluation: 'evaluation',
} as const;

/** The image a repository holds. */
export type ImageId = keyof typeof IMAGE_REPO_SUFFIX;

/** Props for the Images_Stack: only the shared frozen config. */
export type ImagesStackProps = SimtjStackProps;

/** The three image repositories, exposed as typed props for their consumers. */
export class ImagesStack extends SimtjStack {
  /** The SUMO runner image repository `simtj-<env>-sumo-runner`. */
  readonly sumoRepository: IRepository;
  /** The planning agent image repository `simtj-<env>-planning`. */
  readonly planningRepository: IRepository;
  /** The evaluation agent image repository `simtj-<env>-evaluation`. */
  readonly evaluationRepository: IRepository;

  constructor(scope: Construct, name: string, props: ImagesStackProps) {
    super(scope, name as StackName, props);
    const { config } = props;
    const build = (id: ImageId, logicalId: string, label: string): Repository =>
      new Repository(this, logicalId, {
        repositoryName: checkPhysicalName(
          'lowercase',
          `${config.lowerPrefix}${IMAGE_REPO_SUFFIX[id]}`,
          config.env,
        ),
        imageTagMutability: TagMutability.IMMUTABLE,
        imageScanOnPush: true,
        lifecycleRules: [
          {
            description: `Keep the ${String(KEEP_IMAGE_COUNT)} most recent ${label} images (5.13).`,
            tagStatus: TagStatus.ANY,
            maxImageCount: KEEP_IMAGE_COUNT,
          },
        ],
        // RETAIN in every Environment: images outlive a rollback of dependents.
        removalPolicy: RemovalPolicy.RETAIN,
        emptyOnDelete: false,
      });
    this.sumoRepository = build('sumo', 'SumoRepository', 'SUMO');
    this.planningRepository = build('planning', 'PlanningRepository', 'planning');
    this.evaluationRepository = build('evaluation', 'EvaluationRepository', 'evaluation');
  }
}
