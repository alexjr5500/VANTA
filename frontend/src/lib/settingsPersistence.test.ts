import {describe,expect,it} from 'vitest';
import {localSettingsValue,settingsScrollKey,isSettingsPage,parseSettingsScrollOffset,settingsReturnPath,settingsLinkWithReturn} from './settingsPersistence';
describe('settings persistence',()=>{
 it('ignores corrupt, unknown and wrongly typed preferences',()=>{
  const defaults={autoplay:true,quality:'auto'};
  expect(localSettingsValue('{"autoplay":false,"quality":"bogus","extra":true}',defaults)).toEqual({autoplay:false,quality:'auto'});
  expect(localSettingsValue('{"autoplay":"false"}',defaults)).toEqual(defaults);
  expect(localSettingsValue('broken',defaults)).toEqual(defaults);
  expect(localSettingsValue('{"speed":"2"}',{speed:'1'})).toEqual({speed:'2'});
 });
 it('treats both settings hubs as scroll pages, not profile viewers',()=>{
  expect(['/settings','/profile/settings','/settings/chat'].every(isSettingsPage)).toBe(true);
  expect(['/profile','/profile/alex','/settings-other'].some(isSettingsPage)).toBe(false);
  expect(parseSettingsScrollOffset('123')).toBe(123);
  for(const raw of [null,'NaN','-1','Infinity'])expect(parseSettingsScrollOffset(raw)).toBe(0);
 });
 it('restores the hub only when returning to the hub, not when opening a subpage',()=>{
  expect(settingsScrollKey('/profile/settings')).toBe(settingsScrollKey('/settings'));
  expect(settingsScrollKey('/settings/chat')).not.toBe(settingsScrollKey('/settings'));
 });
});

describe('settings return navigation',()=>{
 it('retains the origin and existing query parameters for internal links',()=>{
  expect(settingsLinkWithReturn('/settings/content?tab=media','/settings/explore')).toBe('/settings/content?tab=media&returnTo=%2Fsettings%2Fexplore');
  expect(settingsLinkWithReturn('/discover','/settings/explore')).toBe('/discover');
 });
 it('rejects external, traversal and same-page return targets',()=>{
  for(const path of ['//example.com','https://example.com','/settings/../profile','/settings/%2e%2e','/settings/content','/profile']) expect(settingsReturnPath(path,'/settings/content')).toBeNull();
  expect(settingsReturnPath('/settings/explore','/settings/content')).toBe('/settings/explore');
 });
});
