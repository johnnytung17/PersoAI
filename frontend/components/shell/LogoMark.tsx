// PersoAI square logo: a "P" that doubles as a bookmark, with an AI "eye" in the bowl.
export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" className={className} aria-hidden focusable="false">
      <rect width="1024" height="1024" rx="180" fill="#0056D2" />
      <path fill="#fff" d="M262 180H378V844L320 786L262 844Z" />
      <circle cx="512" cy="430" r="192" fill="none" stroke="#fff" strokeWidth="116" />
      <circle cx="512" cy="430" r="60" fill="#8FB8F5" />
    </svg>
  );
}
