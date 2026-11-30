// One random identifier for this app's WebView storage, created only with consent.
export const androidInstallationKey = 'vanta_android_observed_installation';
export const androidVersionKey = 'vanta_android_observed_version';
export const androidUpdateDismissKey = 'vanta_android_dismissed_update';
export function validAndroidVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2100000000;
}
export function shouldOfferAndroidUpdate(installed: unknown, latest: unknown, dismissed: string | null) {
  return validAndroidVersion(installed) && validAndroidVersion(latest) && latest > installed && dismissed !== String(latest);
}
export function launchReceiptKey(installation: string, version: number) {
  return installation + ':' + version;
}
export function shouldRecordAndroidLaunch(native: boolean, consent: boolean, version: unknown, receipt: string | null, installation: string) {
  return native && consent && validAndroidVersion(version) && receipt !== launchReceiptKey(installation, version);
}
