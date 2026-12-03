/** Parse only known, type-correct local preferences, ignoring corrupted or extra fields. */
export function localSettingsValue<T extends Record<string, boolean | string>>(raw: string|null,defaults:T):T {
  const next={...defaults};
  try {
    const value=JSON.parse(raw||'{}');
    if(!value||typeof value!=='object'||Array.isArray(value))return next;
    for(const key of Object.keys(defaults) as (keyof T)[]){
      if(typeof value[key]!==typeof defaults[key])continue;
      if(key==='speed'&&!['1','1.5','2'].includes(value[key]))continue;
      if(key==='quality'&&!['auto','hd','sd'].includes(value[key]))continue;
      if(['imagePolicy','videoPolicy','autoplayPolicy'].includes(String(key))&&!['legacy','always','wifi','never'].includes(value[key]))continue;
      next[key]=value[key];
    }
  }catch{/* corrupt storage */}
  return next;
}
/** Alias the two settings hubs but isolate each subpage's scroll offset. */
export function settingsScrollKey(pathname:string):string{
  return 'vanta_settings_scroll:'+ (pathname==='/profile/settings'?'/settings':pathname);
}

/** Both hub URLs are ordinary scroll pages, not immersive profile surfaces. */
export function isSettingsPage(pathname:string):boolean {
  return pathname==='/profile/settings'||pathname==='/settings'||pathname.startsWith('/settings/');
}
export function parseSettingsScrollOffset(raw:string|null):number {
  const value=Number(raw);
  return Number.isFinite(value)&&value>=0?value:0;
}

/** Only internal settings paths are accepted as back destinations. */
export function settingsReturnPath(value: string | null, current: string): string | null {
  if (!value || !/^\/(?:settings(?:\/[a-zA-Z0-9_-]+)*|profile\/settings)$/.test(value) || value === current) return null;
  return value;
}
export function settingsLinkWithReturn(href: string, current: string | null): string {
  if (!current || !settingsReturnPath(current, href) || !settingsReturnPath(href.split('?')[0], current)) return href;
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('returnTo', current);
  return path + '?' + params.toString();
}
