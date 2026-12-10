// Mail texts. Edit the wording here — nothing else needs to change.
//
// Placeholders: {Vorname} first name, {CODE} six-digit code (code mail only),
// {APP-LINK} app URL, {PROGRAMM} the reply line for the booked programme (welcome mail only).
// Light markup, turned into HTML by mailer.mjs:
//   blank line = new paragraph, **text** = bold, "1. " = numbered list, "- " = bullet list,
//   "   - " (indented) = bullet list inside the numbered item above,
//   [[button:Label|URL]] on its own = button (plain text: "Label: URL").
// The signature is added by mailer.mjs (REMEMBER YOURSELF), not part of the text.

// The three coaching programmes. The welcome mail says how Oliver answers,
// depending on the programme the client booked (rememberyourself.ch/men-coaching).
export const PROGRAMS = ['THE RETURN', 'THE RETURN INTENSIVE', 'THE ANCHOR'];

export const PROGRAM_LINES = {
  de: {
    'THE RETURN': 'Ich lese jeden Check-in und antworte dir mehrmals pro Woche, per Video, Sprachnachricht oder Text.',
    'THE RETURN INTENSIVE': 'Ich lese jeden Check-in, und du bekommst an jedem Werktag innert 24 Stunden eine Sprachnachricht von mir.',
    'THE ANCHOR': 'Ich lese jeden Check-in und antworte, wenn es etwas zu spiegeln gibt. Zwischen unseren monatlichen Sessions erreichst du mich hier.',
  },
  en: {
    'THE RETURN': 'I read every check-in and reply several times a week, by video, voice note or text.',
    'THE RETURN INTENSIVE': "I read every check-in, and you'll get a voice reply from me within 24 hours, every weekday.",
    'THE ANCHOR': "I read every check-in and reply when there's something to mirror back. Between our monthly sessions, this is where you reach me.",
  },
};

export const isProgram = (p) => PROGRAMS.includes(p);

// Welcome mail: no code any more (Oliver, 09.12. 09:56). The client opens the
// app, enters the address and gets a separate code mail (LOGIN_CODE_*).
export const WELCOME_DE = {
  subject: 'Willkommen in der Remember App',
  body: `Hallo {Vorname}

Schön, dass du dabei bist. Die Remember App ist unser täglicher Faden zwischen den Sessions.

[[button:Remember App öffnen|{APP-LINK}]]

Kein Download nötig: Die App ist nicht im App Store, sie läuft direkt über diesen Link.

**So startest du**
1. Öffne den Link oben auf deinem Handy.
2. Leg die App auf deinen Home-Bildschirm:
   - iPhone (Safari): Tippe auf «Teilen» und dann auf «Zum Home-Bildschirm».
   - Android (Chrome): Tippe auf das Menü «⋮» und dann auf «Zum Startbildschirm hinzufügen» oder «App installieren».
3. Öffne die App vom Home-Bildschirm aus und gib deine Mailadresse ein. Innert weniger Sekunden bekommst du einen Login-Code per Mail. Gib ihn ein, danach bleibst du eingeloggt.

**Der tägliche Check-in (etwa 3 bis 5 Minuten, Montag bis Freitag)**
Am besten am Morgen, gleich nach deiner Praxis, zum Beispiel Atemarbeit oder Meditation. Später am Tag oder abends geht auch.
- Fünf Skalen von 1 bis 10: Herz, Kopf, Präsenz, Energie, Verbindung zu anderen. Nicht lange überlegen, die erste Zahl stimmt meistens.
- Deine Praktiken: Meditation, Atemarbeit, Bewegung, Natur. Hake ab, was du gemacht hast oder heute sicher noch machst. Den Rest lässt du leer.
- Dann erzählst du, wie es dir geht (oder du antwortest auf die Frage, die wir abgemacht haben). Am liebsten per Video, ein bis zwei Minuten reichen. Sprachnachricht oder Text gehen auch.

Was ich mir wünsche: Ehrlichkeit statt Perfektion. Ein Check-in an einem schweren Tag ist mehr wert als ein schöner Text an einem guten. Verpasst du einen Tag, machst du am nächsten einfach weiter.

{PROGRAMM}
Unter «Messages» kannst du mir auch zwischendurch schreiben.

Bis bald
Oliver`,
};

// Source: WILLKOMMENSMAIL-EN-v3.md (09.12.2026), word for word. Default for new invitations.
export const WELCOME_EN = {
  subject: 'Welcome to the Remember app',
  body: `Hi {Vorname}

Good to have you here. The Remember app is our daily thread between sessions.

[[button:Open the Remember app|{APP-LINK}]]

No download needed: the app isn't in the App Store, it runs straight from this link.

**Getting started**
1. Open the link above on your phone.
2. Add the app to your home screen:
   - iPhone (Safari): tap «Share», then «Add to Home Screen».
   - Android (Chrome): tap the menu «⋮», then «Add to Home screen» or «Install app».
3. Open the app from your home screen and enter your email address. You'll receive a login code by email within a few seconds. Enter it, and you'll stay logged in after that.

**Your daily check-in (about 3 to 5 minutes, Monday to Friday)**
Best in the morning, right after your practice, for example breathwork or meditation. Later in the day or in the evening works too.
- Five scales from 1 to 10: Heart Connection, Mind Activity, Presence, Energy Level, Connection to Others. Don't think too long, the first number is usually the right one.
- Your practices: Meditation, Breathwork, Exercise, Nature. Tick what you've done or know you'll still do today. Leave the rest blank.
- Then tell me how you are (or answer the prompt we agreed on). Video works best, one to two minutes is enough. A voice note or text works too.

What I ask of you: honesty, not perfection. A check-in on a hard day is worth more than a polished one on a good day. If you miss a day, simply pick it up the next.

{PROGRAMM}
You can also write to me anytime under «Messages».

See you soon
Oliver`,
};

// Code for every login (first login, new device, after logout). Short on purpose.
export const LOGIN_CODE_DE = {
  subject: 'Dein Login-Code für Remember',
  body: `Hallo {Vorname}

Dein Login-Code für die Remember App:

**{CODE}**
Gültig für 10 Minuten.

Hast du diesen Code nicht angefordert, kannst du diese Mail einfach ignorieren.

Oliver`,
};

export const LOGIN_CODE_EN = {
  subject: 'Your Remember login code',
  body: `Hi {Vorname}

Your login code for the Remember app:

**{CODE}**
Valid for 10 minutes.

If you didn't ask for this code, you can ignore this email.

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
