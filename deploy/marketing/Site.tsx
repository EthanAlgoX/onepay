import Marketing, { AppOrigin } from '../../cloud/edge/Marketing';
import Marketplace from '../../cloud/edge/Marketplace';
import QuickStart from '../../cloud/edge/QuickStart';
import Integrations from '../../cloud/edge/Integrations';

export const app = 'https://onepay-beta.firmsaffron7.chatgpt.site';

export function Site({ path }: { path: string }) {
  return (
    <AppOrigin.Provider value={app}>
      {path === '/integrations' ? (
        <Integrations />
      ) : path.endsWith('/start') ? (
        <QuickStart english={path.startsWith('/en/')} />
      ) : path.endsWith('/marketplace') ? (
        <Marketplace english={path.startsWith('/en/')} />
      ) : (
        <Marketing
          pricing={path === '/pricing' || path === '/en/pricing'}
          english={path === '/en' || path === '/en/pricing'}
        />
      )}
    </AppOrigin.Provider>
  );
}
