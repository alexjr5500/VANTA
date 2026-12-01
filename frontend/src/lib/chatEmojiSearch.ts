export type EmojiEntry = { symbol: string; name: string; keywords: string; category: string };
const groups: Record<string, string[]> = {
  Faces: ['😀|grinning face|happy smile joy','😃|big smile|happy joy','😄|smiling eyes|happy joy','😁|beaming face|grin happy','😅|sweat smile|nervous relief','😂|tears of joy|laugh funny lol','🤣|rolling laughing|rofl funny lol','😊|smiling face|happy blush','😇|halo|angel innocent','🙂|slight smile|happy','😉|wink|flirt','😌|relieved|calm peace','😍|heart eyes|love adore','🥰|smiling hearts|love affection','😘|blowing kiss|love','😗|kiss|love','😙|smiling kiss|love','😋|yummy|food delicious','😛|tongue|silly','😜|winking tongue|silly','🤪|zany face|crazy','😝|squinting tongue|silly','🤑|money face|rich cash','🤗|hug|embrace','🤭|giggle|oops','🫢|surprise|gasp','🫣|peeking|shy','🤫|shush|quiet secret','🤔|thinking|hmm question','🤐|zipper mouth|secret','🤨|raised eyebrow|skeptical','😐|neutral|straight face','😑|expressionless|bored','😶|no mouth|silent','🫥|dotted face|invisible','😏|smirk|flirt','😒|unamused|annoyed','🙄|eye roll|annoyed','😬|grimace|awkward','🤥|lying|pinocchio','😔|pensive|sad','😪|sleepy|tired','🤤|drool|hungry','😴|sleep|tired night','😷|mask|sick','🤒|thermometer|sick fever','🤕|bandage|hurt','🤢|nauseous|sick','🤮|vomit|sick','🥴|woozy|dizzy','😵|dizzy|shock','🤯|mind blown|wow','🤠|cowboy|hat','🥳|party face|birthday celebration','🥸|disguise|glasses','😎|sunglasses|cool','😢|crying|sad tears','😭|sobbing|sad tears','😡|angry|mad rage','😱|scream|scared shock','🤩|star eyes|excited wow'],
  Gestures: ['👍|thumbs up|like yes approval','👎|thumbs down|dislike no','👊|fist bump|punch','✊|raised fist|solidarity','🤛|left fist|bump','🤜|right fist|bump','👏|clapping|applause congratulations','🙌|raised hands|celebrate','👐|open hands|hug','🤲|palms up|prayer','🤝|handshake|deal agreement','🙏|folded hands|pray thanks please','✌️|victory|peace','🤟|love you|hand','🤘|rock on|horns','🤙|call me|phone','👈|point left|direction','👉|point right|direction','👆|point up|direction','👇|point down|direction','👍🏽|thumbs up medium skin|like yes','👎🏽|thumbs down medium skin|no','👊🏽|fist bump medium skin|punch','✊🏽|raised fist medium skin|solidarity','👋|wave|hello goodbye','🫶|heart hands|love','💪|flex|strong muscle'],
  Hearts: ['❤️|red heart|love','🧡|orange heart|love','💛|yellow heart|love','💚|green heart|love','💙|blue heart|love','💜|purple heart|love vanta','🖤|black heart|love','🤍|white heart|love','🤎|brown heart|love','💔|broken heart|sad breakup','❣️|heart exclamation|love','💕|two hearts|love','💞|revolving hearts|love','💓|beating heart|love','💗|growing heart|love','💖|sparkling heart|love','💘|heart arrow|love cupid','💝|heart gift|love','💟|heart decoration|love','♥️|heart suit|love'],
  Objects: ['🎉|party popper|congratulations birthday','🎊|confetti|party celebration','🎈|balloon|birthday party','🎁|gift|present birthday','🏆|trophy|winner champion','🥇|gold medal|winner','🥈|silver medal|second','🥉|bronze medal|third','⚽|football|soccer sport','🏀|basketball|sport','🏈|american football|sport','⚾|baseball|sport','🎾|tennis|sport','🏐|volleyball|sport','🏓|ping pong|sport','🎯|target|goal','🎮|controller|game','🎲|dice|game','🎸|guitar|music','🎹|piano|music','🎺|trumpet|music','🎵|music note|song','🎶|music notes|song','📸|camera flash|photo','📷|camera|photo','🎥|movie camera|video','📽️|film projector|movie','💻|laptop|computer','📱|phone|mobile','⌚|watch|time','🎧|headphones|music'],
  Nature: ['🌍|earth africa|world globe','🌎|earth america|world','🌏|earth asia|world','🌐|globe|internet world','🌈|rainbow|color','☀️|sun|sunny weather','🌤️|partly sunny|weather','⛅|cloud sun|weather','🌦️|sun shower|rain','🌧️|rain|weather','⛈️|storm|weather','🌩️|lightning cloud|storm','🌨️|snow cloud|winter','❄️|snowflake|winter cold','🔥|fire|hot lit','💫|dizzy star|sparkle','⭐|star|favorite','🌟|glowing star|shine','✨|sparkles|magic','⚡|lightning|energy','💥|collision|boom','🌸|cherry blossom|flower','🌺|hibiscus|flower','🌻|sunflower|flower','🌹|rose|flower love','🍀|clover|luck','🌿|herb|plant','🌴|palm|tree','🌵|cactus|plant','🎄|christmas tree|holiday'],
  Food: ['🍕|pizza|food','🍔|burger|food','🍟|fries|food','🍗|chicken|food','🍚|rice|food','🍜|noodles|food','🍰|cake|birthday dessert','🎂|birthday cake|celebration','☕|coffee|drink','🍵|tea|drink','🥤|cup|drink','🍉|watermelon|fruit','🍎|apple|fruit','🍌|banana|fruit'],
};
export const CHAT_EMOJI_CATEGORIES = Object.keys(groups);
export const CHAT_EMOJIS: readonly EmojiEntry[] = Object.entries(groups).flatMap(([category, items]) => items.map(item => {
  const [symbol, name, keywords] = item.split('|');
  return { symbol, name, keywords, category };
}));
export function matchesChatPanelQuery(text: string, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  return normalized === '' || normalized.split(/\s+/).every(term => text.toLowerCase().includes(term));
}
export function searchChatEmojis(query: string, category: string): EmojiEntry[] {
  return CHAT_EMOJIS.filter(entry => query.trim()
    ? matchesChatPanelQuery(`${entry.symbol} ${entry.name} ${entry.keywords} ${entry.category}`, query)
    : entry.category === category);
}
export function insertChatEmoji(text: string, emoji: string, start: number, end: number): { text: string; caret: number } {
  const from = Math.max(0, Math.min(text.length, start));
  const to = Math.max(from, Math.min(text.length, end));
  return { text: text.slice(0, from) + emoji + text.slice(to), caret: from + emoji.length };
}
