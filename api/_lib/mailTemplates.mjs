// Mail texts. Edit the wording here — nothing else needs to change.
//
// Placeholders: {Vorname} first name, {CODE} six-digit code, {APP-LINK} app URL,
// {PROGRAMM} the reply line for the booked programme (welcome mail only).
// Light markup, turned into HTML by mailer.mjs:
//   blank line = new paragraph, **text** = bold, "1. " = numbered list, "- " = bullet list.
// The signature is added by mailer.mjs (REMEMBER YOURSELF), not part of the text.

// The three coaching programmes. The welcome mail says how Oliver answers,
// depending on the programme the client booked (rememberyourself.ch/men-coaching).
export const PROGRAMS = ['THE RETURN', 'THE RETURN INTENSIVE', 'THE ANCHOR'];

export const PROGRAM_LINES = {
  de: {
    'THE RETURN': 'Ich lese jeden Check-in und antworte dir mehrmals pro Woche, per Video, Sprachnachricht oder Text.',
    'THE RETURN INTENSIVE': 'Ich lese jeden Check-in, und du bekommst jeden Tag innert 24 Stunden eine Sprachnachricht von mir.',
    'THE ANCHOR': 'Ich lese jeden Check-in und antworte, wenn es etwas zu spiegeln gibt. Zwischen unseren monatlichen Sessions erreichst du mich hier.',
  },
  en: {
    'THE RETURN': 'I read every check-in and reply several times a week, by video, voice note or text.',
    'THE RETURN INTENSIVE': "I read every check-in, and you'll get a voice reply from me within 24 hours, every day.",
    'THE ANCHOR': "I read every check-in and reply when there's something to mirror back. Between our monthly sessions, this is where you reach me.",
  },
};

export const isProgram = (p) => PROGRAMS.includes(p);

// Source: WILLKOMMENSMAIL-ENTWURF.md v1 (09.12.2026), with Oliver's additions of 09.12. 07:43.
export const WELCOME_DE = {
  subject: 'Willkommen in der Remember App',
  body: `Hallo {Vorname}

Schön, dass du dabei bist. Die Remember App ist unser täglicher Faden zwischen den Sessions. Hier ist dein Code für den ersten Login:

**{CODE}**
(gilt 10 Minuten) Ist er abgelaufen, gib in der App einfach deine Mailadresse ein, dann kommt ein neuer.

**So startest du**
1. Öffne {APP-LINK} auf deinem iPhone in Safari.
2. Tippe auf «Teilen» und dann auf «Zum Home-Bildschirm». Dann hast du die App wie jede andere auf dem Handy.
3. Gib deine Mailadresse und den Code ein. Danach bleibst du eingeloggt.

**Der tägliche Check-in (etwa 5 Minuten)**
Einmal am Tag, am besten am Morgen, nimmst du dir ein paar Minuten für dich:
- Fünf Skalen von 1 bis 10: Herz, Kopf, Präsenz, Energie, Verbindung zu anderen. Nicht lange überlegen, die erste Zahl stimmt meistens.
- Abhaken, was du gemacht hast: Meditation, Atemarbeit, Bewegung, Natur.
- Dann erzählst du, wie es dir geht. Am liebsten per Video, ein bis drei Minuten reichen. Sprachnachricht oder Text gehen auch.

Was ich mir wünsche: Ehrlichkeit statt Perfektion. Ein Check-in an einem schweren Tag ist mehr wert als ein schöner Text an einem guten. Verpasst du einen Tag, machst du am nächsten einfach weiter.

{PROGRAMM}
Unter «Messages» kannst du mir auch zwischendurch schreiben.

Bis bald
Oliver`,
};

// Source: WILLKOMMENSMAIL-EN-v2.md (09.12.2026), word for word. Default for new invitations.
export const WELCOME_EN = {
  subject: 'Welcome to the Remember app',
  body: `Hi {Vorname}

Good to have you here. The Remember app is our daily thread between sessions. Here's your code for the first login:

**{CODE}**
Valid for 10 minutes. If it has expired, just enter your email address in the app and a new one will arrive.

**Getting started**
1. Open {APP-LINK} on your iPhone in Safari.
2. Tap «Share», then «Add to Home Screen». The app now sits on your phone like any other.
3. Enter your email address and the code. You'll stay logged in after that.

**Your daily check-in (about 5 minutes)**
Once a day, ideally in the morning, take a few minutes for yourself:
- Five scales from 1 to 10: Heart Connection, Mind Activity, Presence, Energy Level, Connection to Others. Don't think too long, the first number is usually the right one.
- Tick what you did: Meditation, Breathwork, Exercise, Nature.
- Then tell me how you are. Video works best, one to three minutes is enough. A voice note or text works too.

What I ask of you: honesty, not perfection. A check-in on a hard day is worth more than a polished one on a good day. If you miss a day, simply pick it up the next.

{PROGRAMM}
You can also write to me anytime under «Messages».

See you soon
Oliver`,
};

// Code for every later login (new device, after logout).
export const LOGIN_CODE_DE = {
  subject: 'Dein Code für Remember: {CODE}',
  body: `Hallo {Vorname}

Dein Code für die Remember App:

**{CODE}**
(gilt 10 Minuten)

Hast du keinen Code angefordert, kannst du diese Mail einfach löschen.

Oliver`,
};

export const LOGIN_CODE_EN = {
  subject: 'Your Remember code: {CODE}',
  body: `Hi {Vorname}

Your code for the Remember App:

**{CODE}**
(valid for 10 minutes)

If you did not ask for a code, just delete this mail.

Oliver`,
};

export const TEMPLATES = {
  welcome: { de: WELCOME_DE, en: WELCOME_EN },
  code: { de: LOGIN_CODE_DE, en: LOGIN_CODE_EN },
};

export function pickTemplate(kind, language) {
  const set = TEMPLATES[kind];
  if (!set) throw new Error(`unknown mail template ${kind}`);
  return set[language] || set.de;
}

/** Replace {Vorname}, {CODE}, {APP-LINK}, {PROGRAMM}. */
export function fillTemplate(text, { firstName, code, appLink, programLine }) {
  return text
    .replaceAll('{Vorname}', firstName || '')
    .replaceAll('{CODE}', code || '')
    .replaceAll('{APP-LINK}', appLink || '')
    .replaceAll('{PROGRAMM}', programLine || '');
}

/** Reply line for a programme in a language. Throws on an unknown programme. */
export function programLine(program, language) {
  if (!isProgram(program)) throw new Error('unknown programme');
  return (PROGRAM_LINES[language] || PROGRAM_LINES.en)[program];
}
