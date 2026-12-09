// Mail texts. Edit the wording here — nothing else needs to change.
//
// Placeholders: {Vorname} first name, {CODE} six-digit code, {APP-LINK} app URL.
// Light markup, turned into HTML by mailer.mjs:
//   blank line = new paragraph, **text** = bold, "1. " = numbered list, "- " = bullet list.
// The signature is added by mailer.mjs (REMEMBER YOURSELF), not part of the text.

// Source: WILLKOMMENSMAIL-ENTWURF.md v1 (09.12.2026) — Oliver is still reviewing it.
export const WELCOME_DE = {
  subject: 'Willkommen in der Remember App',
  body: `Hallo {Vorname}

Schön, dass du dabei bist. Die Remember App ist unser täglicher Faden zwischen den Sessions. Hier ist dein Code für den ersten Login:

**{CODE}**
(gilt 10 Minuten)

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

Ich schaue mir deine Check-ins an und antworte dir in der App, per Video, Sprachnachricht oder Text. Unter «Messages» kannst du mir auch zwischendurch schreiben.

Bis bald
Oliver`,
};

// DRAFT: translated from WELCOME_DE, not yet reviewed by Oliver.
export const WELCOME_EN = {
  subject: 'Welcome to the Remember App',
  body: `Hi {Vorname}

Good to have you with us. The Remember App is our daily thread between the sessions. Here is your code for the first login:

**{CODE}**
(valid for 10 minutes)

**How to start**
1. Open {APP-LINK} on your iPhone in Safari.
2. Tap «Share», then «Add to Home Screen». Now you have the app on your phone like any other.
3. Enter your email address and the code. After that you stay logged in.

**The daily check-in (about 5 minutes)**
Once a day, ideally in the morning, take a few minutes for yourself:
- Five scales from 1 to 10: heart, mind, presence, energy, connection to others. Don't think too long, the first number is usually right.
- Tick off what you did: meditation, breathwork, movement, nature.
- Then tell me how you are. Video is best, one to three minutes is enough. A voice message or text works too.

What I ask of you: honesty over perfection. A check-in on a hard day is worth more than a beautiful text on a good one. If you miss a day, just carry on the next.

I look at your check-ins and answer you in the app, by video, voice message or text. Under «Messages» you can also write to me in between.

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

/** Replace {Vorname}, {CODE}, {APP-LINK}. */
export function fillTemplate(text, { firstName, code, appLink }) {
  return text
    .replaceAll('{Vorname}', firstName || '')
    .replaceAll('{CODE}', code || '')
    .replaceAll('{APP-LINK}', appLink || '');
}
