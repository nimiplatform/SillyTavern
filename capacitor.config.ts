import type { CapacitorConfig } from '@capacitor/cli';
import type { NimiRemoteAppConfig } from '@nimiplatform/app-shell';
import { resolveDevelopmentRealm } from '@nimiplatform/app-tools/development';

const realm = resolveDevelopmentRealm();
if (realm.name !== 'local') throw new Error('SillyTavern Android has only a local test source; select the local Realm explicitly.');
export const mobileAccess: Omit<NimiRemoteAppConfig, 'fetch' | 'credentialMode'> = {
    appId: 'org.nimiplatform.sillytavern', clientId: 'org.nimiplatform.sillytavern.android.dev',
    realmEnvironmentId: realm.environmentId, realmBaseUrl: realm.apiOrigin,
    officialWebBaseUrl: realm.webOrigin, redirectUri: 'ai.nimi.apps.sillytavern.dev:/oauth/callback',
    enableTunnel: true,
};
const config: CapacitorConfig = {
    appId: 'ai.nimi.apps.sillytavern.dev', appName: 'SillyTavern', webDir: 'dist-mobile', loggingBehavior: 'none',
    server: { androidScheme: 'https' }, android: { resolveServiceWorkerRequests: true, useLegacyBridge: false, minWebViewVersion: 120 },
    plugins: { NimiAppAccess: { realmBaseUrl: mobileAccess.realmBaseUrl, clientId: mobileAccess.clientId, redirectUri: mobileAccess.redirectUri } },
};
export default config;
