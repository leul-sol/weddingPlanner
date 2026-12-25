import type { TemplateLanguage } from './templates';

/**
 * Fixed interface text on the guest invitation page and RSVP form, in
 * English and Amharic. The couple edits the headline copy in the template;
 * these labels are the same for every wedding. {n}, {max} and {date} are
 * filled in by the page.
 *
 * The Amharic text should be reviewed by a native speaker before launch.
 */
export interface GuestStrings {
  and: string;
  groupFor: string;
  groupForNames: string;
  venue: string;
  openMap: string;
  questions: string;
  ethiopianCalendar: string;
  replyBy: string;
  willAttend: string;
  yesSingle: string;
  yesGroup: string;
  noSingle: string;
  noGroup: string;
  howMany: string;
  admitsUpTo: string;
  dietary: string;
  dietaryPlaceholder: string;
  accessibility: string;
  accessibilityPlaceholder: string;
  dietaryShown: string;
  accessibilityShown: string;
  send: string;
  sending: string;
  cancel: string;
  change: string;
  comingGroup: string;
  comingSingle: string;
  declined: string;
  thanksYes: string;
  thanksNo: string;
  chooseAnswer: string;
  sendFailed: string;
  closedEnded: string;
  closedDeadline: string;
  footer: string;
  previewOnly: string;
  entryTitle: string;
  entryHelp: string;
  entrySave: string;
  entryPreview: string;
}

export const GUEST_STRINGS: Record<TemplateLanguage, GuestStrings> = {
  EN: {
    and: '&',
    groupFor: 'This invitation is for up to {n} people.',
    groupForNames: 'This invitation is for up to {n} people: {names}.',
    venue: 'Venue:',
    openMap: 'Open the map →',
    questions: 'Questions?',
    ethiopianCalendar: 'Ethiopian calendar',
    replyBy: 'Please reply by {date}.',
    willAttend: 'Will you attend?',
    yesSingle: 'Yes, I will attend',
    yesGroup: 'Yes, we will attend',
    noSingle: "Sorry, I can't make it",
    noGroup: "Sorry, we can't make it",
    howMany: 'How many people are coming, you included?',
    admitsUpTo: 'This invitation admits up to {n} people.',
    dietary: 'Dietary needs (optional)',
    dietaryPlaceholder: 'e.g. vegetarian, fasting, allergies',
    accessibility: 'Accessibility needs (optional)',
    accessibilityPlaceholder: 'e.g. wheelchair access, seating near the entrance',
    dietaryShown: 'Dietary needs',
    accessibilityShown: 'Accessibility',
    send: 'Send RSVP',
    sending: 'Sending…',
    cancel: 'Cancel',
    change: 'Change my answer',
    comingGroup: "You're coming: {n} of {max} people.",
    comingSingle: "You're coming. We look forward to seeing you!",
    declined: "You've let us know you can't attend.",
    thanksYes: 'Thank you! Your RSVP has been received.',
    thanksNo: 'Thank you for letting us know.',
    chooseAnswer: 'Please choose whether you will attend.',
    sendFailed: 'Could not send your RSVP. Try again.',
    closedEnded: 'This wedding has taken place, so RSVP is closed.',
    closedDeadline: 'The RSVP deadline has passed. Please contact the couple directly.',
    footer: 'This link is your personal invitation.',
    previewOnly: 'Preview: answers are not sent.',
    entryTitle: 'Your entry pass',
    entryHelp: 'Show this QR code at the entrance. Keep it to yourself: it admits the people on this invitation.',
    entrySave: 'Save the QR code',
    entryPreview: "Each guest's own QR code appears here.",
  },
  AM: {
    and: 'እና',
    groupFor: 'ይህ ግብዣ እስከ {n} ሰዎች ድረስ ነው።',
    groupForNames: 'ይህ ግብዣ እስከ {n} ሰዎች ድረስ ነው፦ {names}።',
    venue: 'ቦታ፦',
    openMap: 'ካርታውን ይክፈቱ →',
    questions: 'ጥያቄ ካለዎት፦',
    ethiopianCalendar: 'በኢትዮጵያ አቆጣጠር',
    replyBy: 'እባክዎ እስከ {date} ድረስ ምላሽ ይስጡ።',
    willAttend: 'ይገኛሉ?',
    yesSingle: 'አዎ፣ እገኛለሁ',
    yesGroup: 'አዎ፣ እንገኛለን',
    noSingle: 'ይቅርታ፣ መገኘት አልችልም',
    noGroup: 'ይቅርታ፣ መገኘት አንችልም',
    howMany: 'እርስዎን ጨምሮ ስንት ሰዎች ይመጣሉ?',
    admitsUpTo: 'ይህ ግብዣ እስከ {n} ሰዎች ያስገባል።',
    dietary: 'የምግብ ፍላጎቶች (አማራጭ)',
    dietaryPlaceholder: 'ለምሳሌ፦ ጾም፣ አትክልት ብቻ፣ አለርጂ',
    accessibility: 'የተደራሽነት ፍላጎቶች (አማራጭ)',
    accessibilityPlaceholder: 'ለምሳሌ፦ የዊልቸር መግቢያ፣ በር አጠገብ መቀመጫ',
    dietaryShown: 'የምግብ ፍላጎቶች',
    accessibilityShown: 'ተደራሽነት',
    send: 'ምላሽ ይላኩ',
    sending: 'በመላክ ላይ…',
    cancel: 'ይቅር',
    change: 'ምላሼን ልቀይር',
    comingGroup: 'ይመጣሉ፦ ከ{max} ሰዎች {n}።',
    comingSingle: 'እንደሚመጡ አረጋግጠዋል። እርስዎን ለማየት በጉጉት እንጠብቃለን!',
    declined: 'መገኘት እንደማይችሉ አሳውቀውናል።',
    thanksYes: 'እናመሰግናለን! ምላሽዎ ደርሶናል።',
    thanksNo: 'ስላሳወቁን እናመሰግናለን።',
    chooseAnswer: 'እባክዎ እንደሚገኙ ወይም እንደማይገኙ ይምረጡ።',
    sendFailed: 'ምላሽዎን መላክ አልተቻለም። እንደገና ይሞክሩ።',
    closedEnded: 'ሰርጉ ተፈጽሟል፤ ምላሽ መስጠት ተዘግቷል።',
    closedDeadline: 'የምላሽ መስጫ ጊዜው አልፏል። እባክዎ ሙሽሮቹን በቀጥታ ያነጋግሩ።',
    footer: 'ይህ ሊንክ የእርስዎ የግል ግብዣ ነው።',
    previewOnly: 'ቅድመ እይታ፦ ምላሾች አይላኩም።',
    entryTitle: 'የመግቢያ ማለፊያዎ',
    entryHelp: 'ይህን QR ኮድ በመግቢያው ላይ ያሳዩ። ለሌሎች አያጋሩት፤ በዚህ ግብዣ ላይ ያሉትን ሰዎች ያስገባል።',
    entrySave: 'QR ኮዱን ያስቀምጡ',
    entryPreview: 'የእያንዳንዱ እንግዳ QR ኮድ እዚህ ይታያል።',
  },
};

/** Fill {n}, {max}, {date}, {names} in a guest string. */
export function fillGuestString(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
