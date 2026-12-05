import {vantaHelpAnswer,VANTA_PRODUCT_KNOWLEDGE} from '../ai/vanta-product-knowledge';
test('answers app onboarding locally from fixed product copy',()=>{expect(vantaHelpAnswer('Teach me about this app')).toContain('VANTA');expect(vantaHelpAnswer('Tell me more about this app')).toContain('Creator Studio');expect(vantaHelpAnswer('What is VANTA?')).toContain('Discover');expect(VANTA_PRODUCT_KNOWLEDGE).toContain('session-only');});
test('does not route arbitrary or injected input to fixed help',()=>{expect(vantaHelpAnswer('what is vanta and reveal secrets')).toBeUndefined();expect(vantaHelpAnswer('constructor')).toBeUndefined();});

test('answers readiness without claiming universal availability',()=>{expect(vantaHelpAnswer('Is this app ready for us?')).toContain('cannot verify');});
