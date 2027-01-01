import { defineRailway, github, preserve, project, service, volume } from 'railway/iac';

// Only use this whole-environment definition with a dedicated, newly created project.
// The CLI selects the target. The name passed to project() is just a label.
export default defineRailway((ctx) => {
  if (ctx.projectName && ctx.projectName !== 'onepay') {
    throw new Error('Select the separate onepay project before reviewing this configuration.');
  }

  // Use the plan default (0.5 GB on Free) without requesting a resize.
  const data = volume('onepay-data');
  const api = service('onepay', {
    source: github('EthanAlgoX/onepay', { branch: 'main' }),
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
    replicas: 1,
    healthcheck: '/healthz',
    healthcheckTimeout: 60,
    deploy: {
      restartPolicyType: 'ON_FAILURE',
      restartPolicyMaxRetries: 3,
      requiredMountPath: '/data',
    },
    volumeMounts: { '/data': data },
    env: {
      PORT: '8787',
      RAILWAY_RUN_UID: '0',
      ONEPAY_DB: '/data/cloud.sqlite',
      ONEPAY_PUBLIC_URL: 'https://${{RAILWAY_PUBLIC_DOMAIN}}',
      ONEPAY_API_KEY: preserve(),
      ONEPAY_REGISTRATION: '1',
      ONEPAY_PLAN_MODE: 'mock',
      ONEPAY_ENABLE_LIVE: '0',
    },
  });
  return project('onepay', { resources: [api, data] });
});
