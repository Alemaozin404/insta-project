import { avatarPreset, displayName } from "@/lib/avatar";

type AvatarUser = { name: string; nickname?: string | null; avatar?: string | null };

/** Avatar do usuário: emoji do preset escolhido ou a inicial do apelido/nome. */
export function UserAvatar({ user, className = "h-8 w-8 text-xs" }: { user: AvatarUser; className?: string }) {
  const preset = avatarPreset(user.avatar);
  if (preset) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-full ${className}`}
        style={{ background: `linear-gradient(135deg, ${preset.from}, ${preset.to})` }}
        aria-hidden="true"
      >
        {preset.emoji}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet/70 to-pink/60 font-bold ${className}`}
      aria-hidden="true"
    >
      {displayName(user).slice(0, 1).toUpperCase()}
    </span>
  );
}
