import * as k8s from '@pulumi/kubernetes';
import * as pulumi from '@pulumi/pulumi';
import { createHash } from 'node:crypto';

const config = new pulumi.Config();
const k8sNamespace = config.get('namespace') || 'marketplace';
const numReplicas = config.getNumber('replicas') || 2;
const nodeEnv = config.get('nodeEnv') || 'production';

const dbPassword = config.requireSecret('dbPassword');
const rabbitmqPassword = config.requireSecret('rabbitmqPassword');
// const redisPassword = config.requireSecret('redisPassword');
const jwtPrivateKey = config.requireSecret('jwtPrivateKey');
const jwtPubKey = config.requireSecret('jwtPubKey');
const refreshTokenPepper = config.requireSecret('refreshTokenPepper');
const awsSecretAccessKey = config.requireSecret('awsSecretAccessKey');
const awsAccessKeyId = config.requireSecret('awsAccessKeyId');

// Create a new namespace
const ns = new k8s.core.v1.Namespace('k8sNamespace', {
  metadata: {
    name: k8sNamespace,
  },
});

const APP_IMAGE = 'marketplace-api:1';

const APP_PORT = 3000;
const DB_USER = 'marketplace';
const DB_NAME = 'marketplace';
const DB_HOST = 'pgbouncer';
const DB_PORT = 5433;
const DB_URL = pulumi.interpolate`postgresql://${DB_USER}:${dbPassword}@${DB_HOST}:${DB_PORT}/${DB_NAME}`;
const POSTGRES_SERVICE_NAME = 'pgdb';
const RABBIT_SERVICE_NAME = 'rabbit';
const RABBITMQ_USER = 'marketplace';
const RABBITMQ_URL = pulumi.interpolate`amqp://${RABBITMQ_USER}:${rabbitmqPassword}@${RABBIT_SERVICE_NAME}:5672`;
const REDIS_CACHE_SERVICE_NAME = 'redis-cache';
const REDIS_CACHE_HOST = `${REDIS_CACHE_SERVICE_NAME}-master`;
const REDIS_CACHE_PORT = 6379;
const REDIS_URL = `redis://${REDIS_CACHE_HOST}:${REDIS_CACHE_PORT}`;
const REDIS_JOBS_SERVICE_NAME = 'redis-queue';
const REDIS_JOBS_HOST = `${REDIS_JOBS_SERVICE_NAME}-master`;
const REDIS_JOBS_PORT = 6379;
const REDIS_JOBS_URL = `redis://${REDIS_JOBS_HOST}:${REDIS_JOBS_PORT}`;
const RATE_LIMIT_TTL = 60;
const RATE_LIMIT_LIMIT = 60;
const JWT_KID = 'k1';
const JWT_TTL_SEC = 900;
const REFRESH_TOKEN_TTL_SEC = 432000;
const S3_ENDPOINT = 'http://garage:3900';
const AWS_REGION = 'us-east-1';
const S3_PRIVATE_BUCKET = 'store-private';

const appConfig = new k8s.core.v1.ConfigMap(
  'marketplace-config',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'marketplace-config',
    },
    data: {
      NODE_ENV: nodeEnv,
      PORT: APP_PORT.toString(),
      // PostgreSQL through PgBouncer
      DB_HOST,
      DB_PORT: DB_PORT.toString(),
      DB_NAME,
      // Redis instances
      REDIS_URL,
      REDIS_JOBS_URL,
      // Rate limit
      RATE_LIMIT_TTL: RATE_LIMIT_TTL.toString(),
      RATE_LIMIT_LIMIT: RATE_LIMIT_LIMIT.toString(),
      // JWT
      JWT_KID,
      JWT_PUBLIC_KEY: jwtPubKey,
      JWT_TTL_SEC: JWT_TTL_SEC.toString(),
      REFRESH_TOKEN_TTL_SEC: REFRESH_TOKEN_TTL_SEC.toString(),
      // Garage
      S3_ENDPOINT,
      S3_PRIVATE_BUCKET,
      AWS_REGION,
    },
  },
  {
    // provider,
    dependsOn: ns,
  },
);

const appSecrets = new k8s.core.v1.Secret(
  'marketplace-secrets',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'marketplace-secrets',
    },
    type: 'Opaque',
    stringData: {
      // Database
      DB_USER: 'marketplace',
      DB_PASSWORD: dbPassword,
      DB_URL,
      // Rabbit
      RABBITMQ_USER,
      RABBITMQ_PASSWORD: rabbitmqPassword,
      // Redis
      // REDIS_PASSWORD: redisPassword,
      RABBITMQ_URL,
      // JWT
      JWT_PRIVATE_KEY: jwtPrivateKey,
      REFRESH_TOKEN_PEPPER: refreshTokenPepper,
      // Garage
      AWS_ACCESS_KEY_ID: awsAccessKeyId,
      AWS_SECRET_ACCESS_KEY: awsSecretAccessKey,
    },
  },
  {
    // provider,
    dependsOn: ns,
  },
);

// https://www.pulumi.com/registry/packages/kubernetes/api-docs/helm/v4/chart/
// https://artifacthub.io/packages/helm/bitnami/postgresql
const postgres = new k8s.helm.v4.Chart(
  'postgres',
  {
    name: 'postgres',
    namespace: k8sNamespace,
    chart: 'postgresql',
    repositoryOpts: {
      repo: 'https://charts.bitnami.com/bitnami',
    },
    version: '18.12.31',
    values: {
      //   image: {
      //     registry: 'registry-1.docker.io',
      //     repository: 'bitnami/postgresql',
      //     tag: 'latest',
      //   },
      fullnameOverride: POSTGRES_SERVICE_NAME,
      architecture: 'standalone',
      auth: {
        username: 'marketplace',
        password: dbPassword,
        database: DB_NAME,
      },
      primary: {
        initdb: {
          scripts: {
            // TODO: must be encrypted, check another config option
            'app-role': `
                CREATE ROLE app_user LOGIN PASSWORD 'app-v1-password';
                GRANT CONNECT ON DATABASE market TO app_user;
            `,
          },
        },
        // PVC
        persistence: {
          enabled: true,
          size: '2Gi',
        },
        resources: {
          requests: {
            cpu: '100m',
            memory: '256Mi',
          },
          limits: {
            cpu: '500m',
            memory: '512Mi',
          },
        },
      },
    },
  },
  {
    // provider,
    dependsOn: ns,
  },
);

const migrationJob = new k8s.batch.v1.Job(
  'marketplace-migrations',
  {
    metadata: {
      name: 'marketplace-migrations',
      namespace: 'marketplace',
    },
    spec: {
      backoffLimit: 2,
      template: {
        spec: {
          restartPolicy: 'Never',
          containers: [
            {
              name: 'migrations',
              image: APP_IMAGE,
              imagePullPolicy: 'IfNotPresent',
              args: [
                '/app/node_modules/typeorm/cli.js',
                'migration:run',
                '-d',
                '/app/dist/data-source.js',
              ],
              env: [
                {
                  name: 'DB_URL',
                  value: pulumi.interpolate`postgresql://${DB_USER}:${dbPassword}@${POSTGRES_SERVICE_NAME}:5432/${DB_NAME}`,
                },
              ],
            },
          ],
        },
      },
    },
  },
  {
    // provider,
    dependsOn: [postgres, appConfig, appSecrets],
  },
);

const seedJob = new k8s.batch.v1.Job(
  'marketplace-seed',
  {
    metadata: {
      name: 'marketplace-seed',
      namespace: 'marketplace',
    },
    spec: {
      backoffLimit: 2,
      template: {
        spec: {
          restartPolicy: 'Never',
          containers: [
            {
              name: 'seed',
              image: APP_IMAGE,
              imagePullPolicy: 'IfNotPresent',
              args: ['/app/dist/seed.js', '--listings=100', '--orders=100'],
              env: [
                {
                  name: 'DB_URL',
                  value: pulumi.interpolate`postgresql://${DB_USER}:${dbPassword}@${POSTGRES_SERVICE_NAME}:5432/${DB_NAME}`,
                },
              ],
            },
          ],
        },
      },
    },
  },
  {
    // provider,
    dependsOn: [migrationJob],
  },
);

// https://artifacthub.io/packages/helm/icoretech/pgbouncer
const pgbouncer = new k8s.helm.v4.Chart(
  'pgbouncer',
  {
    name: 'pgbouncer',
    namespace: k8sNamespace,
    chart: 'pgbouncer',
    repositoryOpts: {
      repo: 'https://icoretech.github.io/helm',
    },
    version: '4.2.6',
    values: {
      image: {
        tag: '1.25.2', // PgBouncer image version
      },
      replicaCount: 1,
      service: {
        type: 'ClusterIP',
        port: 5433,
      },
      config: {
        adminPassword: 'myadminpassword', //TODO: must be secret
        databases: {
          marketplace: {
            host: POSTGRES_SERVICE_NAME,
            port: 5432,
            dbname: DB_NAME,
          },
        },
        authUser: 'marketplace',
        authPassword: dbPassword,
        poolMode: 'transaction',
        maxClientConnections: 200,
        defaultPoolSize: 10,
        pgbouncer: {
          auth_type: 'scram-sha-256',
          max_prepared_statements: 200,
        },
      },
      resources: {
        requests: {
          cpu: '50m',
          memory: '64Mi',
        },
        limits: {
          cpu: '200m',
          memory: '128Mi',
        },
      },
    },
  },
  {
    // provider,
    dependsOn: [postgres],
  },
);

// Generate once and persist this salt.
// It is not a secret.
const RABBITMQ_PASSWORD_SALT = Buffer.from('a1b2c3d4', 'hex');
function rabbitPasswordHash(password: string): string {
  const hash = createHash('sha256')
    .update(RABBITMQ_PASSWORD_SALT)
    .update(password)
    .digest();
  return Buffer.concat([RABBITMQ_PASSWORD_SALT, hash]).toString('base64');
}

const def = rabbitmqPassword.apply((v) => ({
  vhosts: [
    {
      name: '/',
    },
  ],
  users: [
    {
      name: RABBITMQ_USER,
      password_hash: rabbitPasswordHash(v),
      hashing_algorithm: 'rabbit_password_hashing_sha256',
      tags: ['administrator'],
    },
  ],
  permissions: [
    {
      user: RABBITMQ_USER,
      vhost: '/',
      configure: '.*',
      write: '.*',
      read: '.*',
    },
  ],
  policies: [
    {
      vhost: '/',
      name: 'DLX',
      pattern: '.*',
      'apply-to': 'queues',
      priority: 5,
      definition: {
        'dead-letter-exchange': 'marketplace.dlx',
      },
    },
    {
      vhost: '/',
      name: 'AE',
      pattern: '.*',
      'apply-to': 'exchanges',
      priority: 5,
      definition: {
        'alternate-exchange': 'marketplace.ae',
      },
    },
  ],
}));

// https://artifacthub.io/packages/helm/bitnami/rabbitmq
const rabbitmq = new k8s.helm.v4.Chart(
  'rabbit',
  {
    name: 'rabbitmq',
    namespace: k8sNamespace,
    chart: 'rabbitmq',
    repositoryOpts: {
      repo: 'https://charts.bitnami.com/bitnami',
    },
    version: '16.0.14',
    values: {
      global: {
        security: {
          allowInsecureImages: true,
        },
      },
      // Custom image fixes error:
      // image "docker.io/bitnami/rabbitmq:4.1.3-debian-12-r1":
      // rpc error: code = NotFound desc = failed to pull and unpack image "docker.io/bitnami/rabbitmq:4.1.3-debian-12-r1":
      // failed to resolve reference "docker.io/bitnami/rabbitmq:4.1.3-debian-12-r1":
      // docker.io/bitnami/rabbitmq:4.1.3-debian-12-r1: not found
      image: {
        registry: 'docker.io',
        repository: 'bitnamilegacy/rabbitmq',
        tag: '4.1.3-debian-12-r1',
      },
      fullnameOverride: RABBIT_SERVICE_NAME,
      replicaCount: 1,
      auth: {
        username: RABBITMQ_USER,
        password: rabbitmqPassword,
        securePassword: false,
        // erlangCookie: 'marketplace-cookie-change-me',
      },
      persistence: {
        enabled: true,
        size: '500Mi',
      },
      resources: {
        requests: {
          cpu: '100m',
          memory: '256Mi',
        },
        limits: {
          cpu: '500m',
          memory: '512Mi',
        },
      },
      livenessProbe: {
        enabled: true,
        initialDelaySeconds: 30,
        failureThreshold: 3,
        periodSeconds: 15,
        timeoutSeconds: 10,
        successThreshold: 1,
      },
      readinessProbe: {
        enabled: true,
        initialDelaySeconds: 10,
        failureThreshold: 2,
        periodSeconds: 20,
        timeoutSeconds: 15,
        successThreshold: 1,
      },
      loadDefinition: {
        enabled: true,
        existingSecret: 'rabbitmq-load-definition',
        file: '/app/load_definition.json',
      },
      extraSecrets: {
        'rabbitmq-load-definition': {
          'load_definition.json': pulumi.jsonStringify(def),
        },
      },
      extraConfiguration: `
        load_definitions = /app/load_definition.json
      `,
    },
  },
  {
    // provider,
    dependsOn: ns,
    transforms: [shortReadinessTimeout],
    customTimeouts: {
      create: '2m',
    },
  },
);

// const rabbitmqInitScript = new k8s.core.v1.ConfigMap(
//   'rabbitmq-init-script',
//   {
//     metadata: {
//       namespace: k8sNamespace,
//       name: 'rabbitmq-init-script',
//     },
//     data: {
//       'init.sh': `
//         #!/bin/bash
//         MAX_RETRIES=10
//         RETRY_INTERVAL=2
//         attempt=0

//         until rabbitmq-diagnostics -q status >/dev/null 2>&1; do
//         ((attempt++))
//         if ((attempt >= MAX_RETRIES)); then
//             echo "RabbitMQ is not ready after $MAX_RETRIES attempts. Exiting."
//             exit 1
//         fi
//         echo "RabbitMQ is not ready. Attempt $attempt/$MAX_RETRIES. Retrying in \${RETRY_INTERVAL}s..."
//         sleep "$RETRY_INTERVAL"
//         done

//         echo "RabbitMQ is ready!"

//         # Set DLX
//         rabbitmqctl set_policy DLX ".*" '{"dead-letter-exchange":"marketplace.dlx"}' --apply-to queues --priority 5
//         # Set Alternate exchange
//         rabbitmqctl set_policy AE ".*" '{"alternate-exchange":"marketplace.ae"}' --apply-to exchanges --priority 5
//     `,
//     },
//   },
//   {
//     // provider,
//     dependsOn: [rabbitmq],
//   },
// );

// const rabbitmqInitJob = new k8s.batch.v1.Job(
//   'rabbitmq-init',
//   {
//     metadata: {
//       namespace: k8sNamespace,
//       name: 'rabbitmq-init',
//     },
//     spec: {
//       backoffLimit: 5,
//       template: {
//         spec: {
//           restartPolicy: 'OnFailure',
//           containers: [
//             {
//               name: 'init',
//               image: 'curlimages/curl:8.12.1',
//               command: ['/bin/bash', '/scripts/init.sh'],
//               envFrom: [
//                 {
//                   secretRef: {
//                     name: appSecrets.metadata.name,
//                   },
//                 },
//               ],
//               volumeMounts: [
//                 {
//                   name: 'scripts',
//                   mountPath: '/scripts',
//                 },
//               ],
//             },
//           ],
//           volumes: [
//             {
//               name: 'scripts',
//               configMap: {
//                 name: rabbitmqInitScript.metadata.name,
//                 defaultMode: 0o755,
//               },
//             },
//           ],
//         },
//       },
//     },
//   },
//   {
//     // provider,
//     dependsOn: [rabbitmq, rabbitmqInitScript],
//   },
// );

// https://artifacthub.io/packages/helm/bitnami/redis
const redisCache = new k8s.helm.v4.Chart(
  'redis-cache',
  {
    name: 'redis-cache',
    namespace: k8sNamespace,
    chart: 'redis',
    repositoryOpts: {
      repo: 'https://charts.bitnami.com/bitnami',
    },
    version: '28.3.17',
    values: {
      fullnameOverride: REDIS_CACHE_SERVICE_NAME,
      architecture: 'standalone',
      auth: {
        enabled: false,
        // password: redisPassword,
      },
      master: {
        persistence: {
          enabled: false,
        },
      },
    },
  },
  {
    // provider,
    dependsOn: ns,
  },
);

const redisQueue = new k8s.helm.v4.Chart(
  'redis-queue',
  {
    name: 'redis-queue',
    namespace: k8sNamespace,
    chart: 'redis',
    repositoryOpts: {
      repo: 'https://charts.bitnami.com/bitnami',
    },
    version: '28.3.17',
    values: {
      fullnameOverride: REDIS_JOBS_SERVICE_NAME,
      architecture: 'standalone',
      auth: {
        enabled: false,
        // password: redisPassword,
      },
      master: {
        persistence: {
          enabled: true,
          size: '500Mi',
        },
        configuration: `
          maxmemory-policy noeviction
          appendonly yes
          appendfsync everysec
        `,
      },
    },
  },
  {
    // provider,
    dependsOn: ns,
    transforms: [shortReadinessTimeout],
  },
);

const garageConfig = new k8s.core.v1.ConfigMap(
  'garage-config',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'garage-config',
    },
    data: {
      'garage.toml': pulumi.interpolate`
        metadata_dir = "/mnt/meta"
        data_dir = "/mnt/data"
        db_engine = "sqlite"

        replication_factor = 1

        rpc_bind_addr = "[::]:3901"
        rpc_public_addr = "127.0.0.1:3901"
        rpc_secret = "5d5bbfec99fcd133084b55e4c5bbb76023dc0c0fe74744ca0381c8c6b6a9a8bc"

        [s3_api]
        s3_region = "us-east-1"
        api_bind_addr = "[::]:3900"
        root_domain = ".s3.garage.localhost"
        public_endpoint = "http://s3.garage.localhost:3900"

        [s3_web]
        bind_addr = "[::]:3902"
        root_domain = ".web.garage.localhost"
        index = "index.html"

        [admin]
        api_bind_addr = "[::]:3903"
        admin_token = "+GvmiST4IOnx5UEgucGoXAXzcKNYBrp6mclmFCksLc8="
        metrics_token = "ui/tlcQzOnilsbUirEe+sydORYCv1tOXgGz90zrrSHY="
    `,
    },
  },
  {
    // provider,
    dependsOn: ns,
  },
);

// https://artifacthub.io/packages/helm/garage/garage
const garage = new k8s.helm.v4.Chart(
  'garage',
  {
    chart: 'oci://git.deuxfleurs.fr/deuxfleurs/charts/garage',
    version: '0.10.7',
    namespace: k8sNamespace,
    values: {
      args: ['server', ' --single-node', ' --default-bucket'],
      environment: [
        { name: 'GARAGE_DEFAULT_ACCESS_KEY', value: awsAccessKeyId },
        { name: 'GARAGE_DEFAULT_SECRET_KEY', value: awsSecretAccessKey },
        { name: 'GARAGE_DEFAULT_BUCKET', value: S3_PRIVATE_BUCKET },
      ],
      deployment: {
        replicaCount: 1,
      },
      garage: {
        singleNode: true,
        replicationFactor: '1',
        existingConfigMap: garageConfig.metadata.name,
      },
      persistence: {
        enabled: true,
        meta: {
          size: '1Gi',
        },
        data: {
          size: '5Gi',
        },
      },
      service: {
        type: 'ClusterIP',
      },
      securityContext: {
        readOnlyRootFilesystem: false,
      },
      livenessProbe: {
        initialDelaySeconds: 10,
        failureThreshold: 3,
        periodSeconds: 20,
        timeoutSeconds: 10,
        httpGet: {
          path: '/health',
          port: 3903, // or the port from garage.admin.apiBindAddr
        },
      },
    },
  },
  { dependsOn: [ns, garageConfig], transforms: [shortReadinessTimeout] },
);

const api = new k8s.apps.v1.Deployment(
  'marketplace-api',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'marketplace-api',
    },
    spec: {
      replicas: numReplicas,
      selector: {
        matchLabels: {
          app: 'marketplace-api',
        },
      },
      strategy: {
        type: 'RollingUpdate',
        rollingUpdate: {
          maxSurge: 1,
          maxUnavailable: 0,
        },
      },
      template: {
        metadata: {
          labels: {
            app: 'marketplace-api',
          },
        },
        spec: {
          terminationGracePeriodSeconds: 20,
          containers: [
            {
              name: 'api',
              image: APP_IMAGE,
              imagePullPolicy: 'IfNotPresent',
              ports: [
                {
                  name: 'http',
                  containerPort: APP_PORT,
                },
              ],
              envFrom: [
                {
                  configMapRef: {
                    name: appConfig.metadata.name,
                  },
                },
                {
                  secretRef: {
                    name: appSecrets.metadata.name,
                  },
                },
              ],
              startupProbe: {
                httpGet: {
                  path: '/healthz',
                  port: 'http',
                },
                periodSeconds: 5,
                failureThreshold: 30,
              },
              livenessProbe: {
                httpGet: {
                  path: '/healthz',
                  port: 'http',
                },
                periodSeconds: 10,
                failureThreshold: 3,
              },
              readinessProbe: {
                httpGet: {
                  path: '/readyz',
                  port: 'http',
                },
                periodSeconds: 5,
                failureThreshold: 3,
              },
              resources: {
                requests: {
                  cpu: '100m',
                  memory: '256Mi',
                },
                limits: {
                  cpu: '500m',
                  memory: '512Mi',
                },
              },
            },
          ],
        },
      },
    },
  },
  {
    // provider,
    dependsOn: [
      ns,
      appConfig,
      appSecrets,
      postgres,
      pgbouncer,
      rabbitmq,
      redisCache,
      redisQueue,
      garage,
    ],
    transforms: [shortReadinessTimeout],
  },
);

const apiService = new k8s.core.v1.Service(
  'marketplace-api-service',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'marketplace-api',
    },
    spec: {
      type: 'NodePort',
      selector: {
        app: 'marketplace-api',
      },
      ports: [
        {
          name: 'http',
          port: 80,
          targetPort: APP_PORT,
          nodePort: 30303,
        },
      ],
    },
  },
  {
    // provider,
    dependsOn: [api],
    customTimeouts: {
      create: '2m',
      update: '2m',
    },
  },
);

const apiHpa = new k8s.autoscaling.v2.HorizontalPodAutoscaler(
  'marketplace-api-hpa',
  {
    metadata: {
      namespace: k8sNamespace,
      name: 'marketplace-api',
    },
    spec: {
      scaleTargetRef: {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        name: 'marketplace-api',
      },
      minReplicas: 2, // In real Cluster this conflicts with Deployment replicas
      maxReplicas: 5,
      metrics: [
        {
          type: 'Resource',
          resource: {
            name: 'cpu',
            target: {
              type: 'Utilization',
              averageUtilization: 70,
            },
          },
        },
      ],
    },
  },
  {
    // provider,
    dependsOn: [api],
  },
);

// TODO: add PDB

function shortReadinessTimeout(
  args: pulumi.ResourceTransformArgs,
): pulumi.ResourceTransformResult {
  if (
    args.type === 'kubernetes:apps/v1:StatefulSet' ||
    args.type === 'kubernetes:apps/v1:Deployment'
  ) {
    args.props.metadata = {
      ...args.props.metadata,
      annotations: {
        ...args.props.metadata?.annotations,
        'pulumi.com/timeoutSeconds': (60 * 2).toString(),
      },
    };
  }

  return {
    props: args.props,
    opts: args.opts,
  };
}
