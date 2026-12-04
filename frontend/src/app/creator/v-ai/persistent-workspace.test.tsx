import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import PersistentVAiWorkspace from './persistent-workspace';
describe('persistent V-Ai workspace',()=>{
 it('renders history controls and privacy notice without pretending other tools are connected',()=>{
  const html=renderToStaticMarkup(<PersistentVAiWorkspace token="qa" models={['auto']}/>);
  expect(html).toContain('Search saved conversations');
  expect(html).toContain('Memory &amp; privacy');
  expect(html).toContain('Clear all chats');
  expect(html).toContain('90 days');
  expect(html).toContain('not connected yet');
 });
});
