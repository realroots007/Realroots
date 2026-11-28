interface LogoProps {
  variant?: 'primary' | 'icon';
  className?: string;
}

export function Logo({ variant = 'primary', className = 'h-10 w-auto text-[#f7e7d0]' }: LogoProps) {
  if (variant === 'icon') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="28 26 144 192"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        aria-label="Real Roots"
        className={className}
      >
        <defs>
          <clipPath id="rr-arch-icon">
            <path d="M35 215V95a65 65 0 0 1 130 0v120z" />
          </clipPath>
        </defs>
        <path d="M35 215V95a65 65 0 0 1 130 0v120z" />
        <path d="M35 150H165" />
        <path d="M100 50C89 64 89 82 100 94C111 82 111 64 100 50Z" />
        <path d="M100 120C86 122 76 114 74 100C90 100 100 106 100 120Z" />
        <path d="M100 120C114 122 124 114 126 100C110 100 100 106 100 120Z" />
        <path d="M100 94V215" />
        <g clipPath="url(#rr-arch-icon)">
          <ellipse cx="100" cy="215" rx="65" ry="64" />
          <ellipse cx="100" cy="215" rx="49" ry="48" />
          <ellipse cx="100" cy="215" rx="33" ry="32" />
          <ellipse cx="100" cy="215" rx="17" ry="16" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 -14 200 254"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Real Roots"
      className={className}
    >
      <defs>
        <clipPath id="rr-arch">
          <path d="M35 215V95a65 65 0 0 1 130 0v120z" />
        </clipPath>
        <path id="rr-text" d="M20.3 49A92 92 0 0 1 179.7 49" />
      </defs>
      <path
        d="M22 215V95A78 78 0 0 1 40.2 44.9M159.8 44.9A78 78 0 0 1 178 95V215"
        strokeWidth="1.4"
      />
      <text
        fill="currentColor"
        stroke="none"
        fontFamily="'Century751 BT','Century Schoolbook',Georgia,serif"
        fontSize="15"
        letterSpacing="2.5"
      >
        <textPath href="#rr-text" startOffset="50%" textAnchor="middle">
          REAL ROOTS
        </textPath>
      </text>
      <path d="M35 215V95a65 65 0 0 1 130 0v120z" />
      <path d="M35 150H165" />
      <path d="M100 50C89 64 89 82 100 94C111 82 111 64 100 50Z" />
      <path d="M100 120C86 122 76 114 74 100C90 100 100 106 100 120Z" />
      <path d="M100 120C114 122 124 114 126 100C110 100 100 106 100 120Z" />
      <path d="M100 94V215" />
      <g clipPath="url(#rr-arch)">
        <ellipse cx="100" cy="215" rx="65" ry="64" />
        <ellipse cx="100" cy="215" rx="49" ry="48" />
        <ellipse cx="100" cy="215" rx="33" ry="32" />
        <ellipse cx="100" cy="215" rx="17" ry="16" />
      </g>
    </svg>
  );
}
