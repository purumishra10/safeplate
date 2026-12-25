import React from "react";

export function SafePlateMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="2"
        fill="#B83A14"
        stroke="#1C1917"
        strokeWidth="1.25"
      />
      {/* Architectural tiffin cloche + base platter */}
      <path
        d="M6.5 18.5H21.5"
        stroke="#FAF7F2"
        strokeWidth="1.6"
        strokeLinecap="square"
      />
      <path
        d="M8.5 18.5C8.5 14.3579 10.9624 11 14 11C17.0376 11 19.5 14.3579 19.5 18.5"
        stroke="#FAF7F2"
        strokeWidth="1.6"
      />
      <rect x="12.75" y="7.5" width="2.5" height="2" fill="#FAF7F2" />
      <path
        d="M9 21.5H19"
        stroke="#F2EAD8"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function DietMark({
  vegType,
  jainFriendly = false,
  showLabel = false,
}: {
  vegType: string;
  jainFriendly?: boolean;
  showLabel?: boolean;
}) {
  const norm = vegType.trim().toLowerCase();
  const isJain = jainFriendly || norm === "jain";
  const isVeg = norm === "veg" || isJain;
  const isEgg = norm === "egg" || norm === "eggetarian";

  const stroke = isVeg ? "#1E5631" : isEgg ? "#855800" : "#9E2A2B";
  const bg = isVeg ? "#E4EDE6" : isEgg ? "#F2EAD8" : "#F2E2E2";
  const label = isJain ? "Jain" : isVeg ? "Veg" : isEgg ? "Egg" : "Non-Veg";

  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <svg
        viewBox="0 0 14 14"
        width="13"
        height="13"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label={label}
        className="shrink-0"
      >
        <rect
          x="0.75"
          y="0.75"
          width="12.5"
          height="12.5"
          rx="1"
          fill={bg}
          stroke={stroke}
          strokeWidth="1.35"
        />
        {isJain ? (
          <path d="M7 3.2L10.8 7L7 10.8L3.2 7L7 3.2Z" fill={stroke} />
        ) : isVeg ? (
          <circle cx="7" cy="7" r="3.1" fill={stroke} />
        ) : (
          <path d="M7 3.4L10.6 10.1H3.4L7 3.4Z" fill={stroke} />
        )}
      </svg>
      {showLabel && (
        <span
          className="text-[11px] font-medium tracking-tight"
          style={{ color: stroke }}
        >
          {label}
        </span>
      )}
    </span>
  );
}

export function MicMark({ active = false }: { active?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect
        x="5.75"
        y="1.75"
        width="4.5"
        height="7.5"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.4"
        fill={active ? "currentColor" : "none"}
      />
      <path
        d="M3.5 7.5C3.5 9.98528 5.51472 12 8 12C10.4853 12 12.5 9.98528 12.5 7.5M8 12V14.25M5.5 14.25H10.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="square"
      />
    </svg>
  );
}

export function SpeakerMark({ enabled = false }: { enabled?: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M2.5 6.25H5.25L8.75 3.25V12.75L5.25 9.75H2.5V6.25Z"
        stroke="currentColor"
        strokeWidth="1.35"
        fill={enabled ? "currentColor" : "none"}
      />
      {enabled ? (
        <path
          d="M11.25 5.5C12.1 6.3 12.1 9.7 11.25 10.5M13 3.8C14.4 5.4 14.4 10.6 13 12.2"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="square"
        />
      ) : (
        <path
          d="M11.25 6.25L14 9.75M14 6.25L11.25 9.75"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="square"
        />
      )}
    </svg>
  );
}
