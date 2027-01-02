import Marketing, { AppOrigin } from '../../cloud/edge/Marketing';
import Integrations from '../../cloud/edge/Integrations';

export const app = 'https://onepay-beta.firmsaffron7.chatgpt.site';

export function Site({ path }: { path: string }) {
  return (
    <AppOrigin.Provider value={app}>
      {path === '/integrations' ? (
        <Integrations />
      ) : (
        <Marketing
          pricing={path === '/pricing' || path === '/en/pricing'}
          english={path === '/en' || path === '/en/pricing'}
        />
      )}
    </AppOrigin.Provider>
  );
}
