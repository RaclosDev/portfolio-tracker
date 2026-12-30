import { DEMO } from '../api/client.ts';
import { AndroidAppBanner } from './AndroidAppBanner.tsx';
import { PushBanner } from './PushBanner.tsx';

/** Los avisos de este dispositivo (la app de Android y las notificaciones), en un trozo aparte: salen con la lista ya pintada. */
export default function DeviceBanners() {
  return <>{!DEMO && <AndroidAppBanner />}<PushBanner /></>;
}
