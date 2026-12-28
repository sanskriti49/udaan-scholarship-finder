export const faqs = [
  {
    id: 'public-access', category: 'Getting started',
    question: 'Do I need an account?',
    answer: 'Not to look around. You can find scholarships, check a paper, use the checklist and read the guides without signing in. You need an account to save scholarships, ask the Navigator a question and get deadline reminders.',
    path: '/navigator', linkLabel: 'Find scholarships',
  },
  {
    id: 'apply', category: 'Getting started',
    question: 'Do I apply through Udaan?',
    answer: 'No. Udaan helps you find scholarships and get ready. You apply on the scholarship’s own website. Opening a link or saving a scholarship here does not send an application.',
    path: '/how-to-apply', linkLabel: 'See how to apply',
  },
  {
    id: 'freshness', category: 'Getting started',
    question: 'Are the deadlines and amounts always right?',
    answer: 'Not always. We collect them from official pages, but they can change before we notice, and some details may be missing. Always check the deadline, amount and rules on the official website before you apply.',
    path: '/scholarships?hasChanges=true', linkLabel: 'See what changed recently',
  },
  {
    id: 'eligibility', category: 'Checks & documents',
    question: 'If Udaan says I fit, will I get the scholarship?',
    answer: 'Not for certain. We compare your details with the rules we have for each scholarship and show you what matches and what doesn’t. The people who give the scholarship make the final decision.',
    path: '/navigator', linkLabel: 'Check what fits you',
  },
  {
    id: 'percentage', category: 'Checks & documents',
    question: 'What does “% of rules met” mean?',
    answer: 'It is how many of the rules we could check match your details. It is not your chance of getting the scholarship. Look at each rule to see what matches, what doesn’t and what we still need to know.',
    path: '/navigator', linkLabel: 'Check your details',
  },
  {
    id: 'scanner', category: 'Checks & documents',
    question: 'What does the paper checker do?',
    answer: 'It reads a photo or PDF of your certificate in Hindi or English, then points out old dates, missing details and names that don’t match. Files can be up to 10 MB, and PDFs up to 5 pages. Your file is read on your own device and is never uploaded. It can’t tell if a paper is genuine.',
    path: '/scanner', linkLabel: 'Check a paper',
  },
  {
    id: 'checklist', category: 'Checks & documents',
    question: 'Does the checklist keep copies of my papers?',
    answer: 'No. It only remembers what you marked, in this browser. It won’t show on your other devices, and clearing your browser data removes it. Marking a paper ready is a note for yourself. Nobody has checked the paper.',
    path: '/documents', linkLabel: 'Open your checklist',
  },
  {
    id: 'saved', category: 'Saved & alerts',
    question: 'Can I save scholarships and follow my application?',
    answer: 'You can save scholarships once you sign in, and come back to their deadlines and links. Udaan can’t see whether you applied or were chosen. Check that on the scholarship’s own website.',
    path: '/saved', linkLabel: 'See saved scholarships',
  },
  {
    id: 'alerts', category: 'Saved & alerts',
    question: 'Will I always get a deadline reminder?',
    answer: 'We send reminders for scholarships you save, if you have turned them on and we know the deadline. An email can still go missing, so keep your own reminder too.',
    path: '/settings?tab=notifications', linkLabel: 'Choose your reminders',
  },
];
