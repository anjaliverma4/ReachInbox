export function Logo() {
  return (
    <div className="flex items-center gap-2 select-none" aria-label="ONG Brand Logo">
      <svg
        width="62"
        height="24"
        viewBox="0 0 92 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Stylized geometric O N G wordmark matching Figma */}
        <path
          d="M4 6H24V26H4V6ZM10 12V20H18V12H10Z"
          fill="#111827"
          fillRule="evenodd"
          clipRule="evenodd"
        />
        <path d="M32 6H38L48 18V6H54V26H48L38 14V26H32V6Z" fill="#111827" />
        <path
          d="M62 6H86V12H68V20H80V16H74V11H86V26H62V6Z"
          fill="#111827"
        />
      </svg>
    </div>
  );
}
