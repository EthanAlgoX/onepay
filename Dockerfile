FROM node:24-alpine
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY cloud/container.mjs cloud/start.mjs cloud/ledger.mjs cloud/server.mjs cloud/pages.mjs cloud/openapi.json cloud/accounts.mjs cloud/portal.mjs cloud/portal-pages.mjs cloud/creem.mjs cloud/plans.mjs ./cloud/
COPY cloud/direct.mjs cloud/payment-core.mjs cloud/payment-rail.mjs cloud/invites.mjs cloud/invite.mjs cloud/statements.mjs cloud/settlements.mjs ./cloud/
COPY cloud/merchant-setup.mjs cloud/business.mjs cloud/business-pages.mjs cloud/fees.mjs cloud/operator.mjs ./cloud/
COPY cloud/fee-checkout.mjs cloud/beta-init.mjs cloud/runtime.mjs ./cloud/
COPY lib/prompt.ts ./lib/
USER node
ENV NODE_ENV=production ONEPAY_HOST=0.0.0.0 PORT=8787 ONEPAY_DB=/data/cloud.sqlite
EXPOSE 8787
HEALTHCHECK --interval=20s --timeout=5s --start-period=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","cloud/container.mjs"]
