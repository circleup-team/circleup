import './newUser.css';

/** Three people, above the page of someone who has no chats yet. */
export function PeoplePicture() {
  return (
    <div className="cu-explore-avatars" aria-hidden="true">
      <svg className="cu-explore-rays" width="44" height="22" viewBox="0 0 44 22" fill="none">
        <path d="M12 18 7 8M22 15V3M32 18l5-10" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      </svg>

      <span className="cu-explore-avatar-ring cu-explore-avatar-side cu-explore-avatar-left">
        <svg viewBox="0 0 80 80">
          <rect width="80" height="80" fill="#e8eef7" />
          <circle cx="40" cy="34" r="14" fill="#f7c8a5" />
          <path d="M26 30c0-10 6-16 14-16s14 6 14 16c-4-5-9-7-14-7s-10 2-14 7Z" fill="#3a2f2a" />
          <circle cx="35" cy="34" r="1.8" fill="#2b2625" />
          <circle cx="45" cy="34" r="1.8" fill="#2b2625" />
          <path d="M36 40c2 2 6 2 8 0" stroke="#9e6248" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M18 80c2-17 11-24 22-24s20 7 22 24Z" fill="#38bdf8" />
        </svg>
      </span>

      <span className="cu-explore-avatar-ring cu-explore-avatar-center">
        <svg viewBox="0 0 100 100">
          <rect width="100" height="100" fill="#eaf0fb" />
          <path d="M27 42c0-18 10-28 23-28s23 10 23 28v22H27V42Z" fill="#2d2926" />
          <circle cx="50" cy="44" r="18" fill="#fbd2b4" />
          <path d="M33 40c4-10 11-15 19-15 7 0 13 4 16 13-6-5-13-6-21-4-5 1-10 3-14 6Z" fill="#2d2926" />
          <circle cx="43.5" cy="43" r="2.2" fill="#2b2625" />
          <circle cx="56.5" cy="43" r="2.2" fill="#2b2625" />
          <circle cx="38" cy="49" r="3" fill="#f49f9b" opacity="0.55" />
          <circle cx="62" cy="49" r="3" fill="#f49f9b" opacity="0.55" />
          <path d="M44 51c3.5 3.5 8.5 3.5 12 0" stroke="#9e6248" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          <path d="M20 100c3-22 15-31 30-31s27 9 30 31Z" fill="#fbbf24" />
        </svg>
      </span>

      <span className="cu-explore-avatar-ring cu-explore-avatar-side cu-explore-avatar-right">
        <svg viewBox="0 0 80 80">
          <rect width="80" height="80" fill="#f4eef7" />
          <path d="M21 38c0-13 8-22 19-22s19 9 19 22v18H21V38Z" fill="#2f2a2a" />
          <circle cx="40" cy="36" r="14" fill="#f8cfb0" />
          <circle cx="35" cy="36" r="1.8" fill="#2b2625" />
          <circle cx="45" cy="36" r="1.8" fill="#2b2625" />
          <path d="M36 42c2 2 6 2 8 0" stroke="#9e6248" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M18 80c2-17 11-24 22-24s20 7 22 24Z" fill="#f472b6" />
        </svg>
      </span>
    </div>
  );
}
