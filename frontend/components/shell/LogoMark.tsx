// PersoAI round logo: a "P" that doubles as a bookmark, with an AI "eye" in the bowl.
export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" className={className} aria-hidden focusable="false">
      <circle cx="512" cy="512" r="512" fill="rgb(var(--bg-indigo-600, 0 86 210))" />
      <path fill="#fff" d="M302 224H418V844L360 786L302 844Z" />
      <circle cx="552" cy="474" r="192" fill="none" stroke="#fff" strokeWidth="116" />
      <circle cx="552" cy="474" r="60" fill="#8FB8F5" />
    </svg>
  );
}
