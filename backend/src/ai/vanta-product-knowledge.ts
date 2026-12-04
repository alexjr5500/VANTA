// Public product reference maintained from README.md, AppLayout.tsx,
// creator/layout.tsx, privacy-center/page.tsx and v-ai.controller.ts.
// Never put credentials, internal operations or user data here.
export const VANTA_PRODUCT_KNOWLEDGE = `
VANTA is a social platform bringing together social discovery, content, live streaming, messaging, communities, creators, digital gifts and a VANTA coin-based economy.
Main navigation: Home (feed and posts), Discover (find content and creators), Reels (short video), Chat (conversations), Profile (your account and social presence). Discover's three-line menu includes Live, Homes, Bookmarks, Creator Studio, VANTA Shop, Gifts, Settings and eligible V-Ai access.
Messaging supports direct messages, groups, channels, conversation controls, media and file sharing, forwarding and search. Live supports hosting/viewing, audience chat, guest requests and host controls. Users can follow creators and engage with content.
Creator Studio includes content management, analytics, live studio, earnings, monetization, community, inbox, verification and security. Availability depends on eligibility and enabled services. VANTA coins are used for supported platform interactions such as digital gifts; consult the VANTA Shop/wallet and displayed terms for current prices, payment options or withdrawal eligibility. Never promise withdrawals or earnings.
Privacy Center includes Privacy, Consent (AI Features), data export, account, devices, reporting, appeals, policies, standards and transparency. Use Settings and Privacy Center to manage preferences; do not claim to change them.
V-Ai is VANTA's assistant, available from Discover's menu when eligible. It helps with onboarding, captions, ideas and general questions. Free chat uses Groq; chat history is session-only and shared usage limits apply. Image generation, voice, documents and other capabilities depend on enabled services. Do not claim unavailable features are active. For an unknown current feature, direct users to the relevant in-app screen or support.
`.trim();
const overview = 'VANTA is a social platform where you can connect with people, discover creators and content, watch or share Reels, join live streams, chat privately or in groups and channels, and support creators with digital gifts.\n\nUse **Home** for your feed, **Discover** to explore, **Reels** for short videos, **Chat** for conversations, and **Profile** to manage your presence. Open Discover’s three-line menu for more destinations, including Creator Studio and V-Ai when eligible.';
const more = overview + '\n\n**Creator Studio** offers tools such as content management, analytics, live streaming and monetization for eligible creators. VANTA coins support digital gifts and other supported interactions. Settings and Privacy Center help you manage account preferences, AI consent, reporting and privacy. Some features depend on eligibility and availability.';
const answers:Record<string,string>={
 'what is vanta':overview,'what is this app':overview,'teach me about this app':more,'teach me about vanta':more,'tell me more about this app':more,'tell me more about vanta':more,'tell me about vanta':more,'what can i do on vanta':more,
 'how do i use creator studio':'Open Discover’s three-line menu and select Creator Studio if you are eligible. You can explore content management, analytics, live studio, earnings and community tools. Availability depends on your account and enabled services.',
 'how does privacy work on vanta':'Open Privacy Center from Settings to review your privacy and consent preferences, data export, account controls, devices, reporting and appeals. In Consent, AI Features controls permission for AI features. You can change your preferences there.'
};
// Only exact, allowlisted public help questions; never interpolate user input.
export function vantaHelpAnswer(question:string):string|undefined{
 const key=question.trim().toLowerCase().replace(/[?.!]+$/,'').trim().replace(/\s+/g,' ');
 return Object.prototype.hasOwnProperty.call(answers,key)?answers[key]:undefined;
}
