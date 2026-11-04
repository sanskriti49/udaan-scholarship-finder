import { ConfusedDetective, DoodleSparkle } from "../components/AnimatedIllustrations";

// Decorative vector collage shares the character style used across Udaan.
export default function ScholarshipSidekick() {
  return <div className="nvd-sidekick" aria-hidden="true">
    <svg className="nvd-sidekick-route" viewBox="0 0 390 210" fill="none" stroke="#24483d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 147c45-86 77 31 119-17s41-88 86-61 28 79 78 48 45-74 75-73" strokeDasharray="5 8" />
      <path d="m365 35 12 8-10 10" />
      <g transform="rotate(-12 82 70)"><rect x="34" y="26" width="102" height="83" rx="9" fill="#f5bcaa" /><path d="m52 50 9 9 15-19m7 12h35M52 78h65M52 92h43" /><path d="m75 17 34 2-2 16-34-2Z" fill="#ffdfa0" stroke="none" /></g>
      <g transform="rotate(10 297 141)"><rect x="249" y="105" width="111" height="72" rx="9" fill="#d9cef4" /><path d="m264 132 39-15 40 15-40 15Z" fill="#fffdf7" /><path d="M278 139v15q25 16 50 0v-15m15-7v22" /></g>
      <circle cx="350" cy="41" r="6" fill="#ffdc70" /><path d="m31 171 4-10 4 10 10 4-10 4-4 10-4-10-10-4Z" fill="#ffdc70" />
    </svg>
    <span className="nvd-sidekick-character"><ConfusedDetective size={160} /></span>
    <span className="nvd-sidekick-spark"><DoodleSparkle size={25} color="#e58b70" /></span>
    <span className="nvd-sidekick-caption">less tab chaos, more possibility.</span>
  </div>;
}
