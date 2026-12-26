export function UserClockIcon({ size = 20, className }: { size?: number | string; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className}>
      <path d="M12 13C8.685 13 6 10.315 6 7C6 3.685 8.685 1 12 1C15.315 1 18 3.685 18 7C18 10.315 15.315 13 12 13ZM12 11C14.21 11 16 9.21 16 7C16 4.79 14.21 3 12 3C9.79 3 8 4.79 8 7C8 9.21 9.79 11 12 11Z" />
      <path d="M12.6 14.02A8 8 0 0 0 4 22H6A6 6 0 0 1 12 16C12.02 15.3 12.24 14.63 12.6 14.02Z" />
      <path fillRule="evenodd" d="M18.5 13.25A5.25 5.25 0 1 1 18.5 23.75A5.25 5.25 0 1 1 18.5 13.25ZM18.5 15A3.5 3.5 0 1 0 18.5 22A3.5 3.5 0 1 0 18.5 15ZM17.75 15.75H19.25V18H21V19.5H17.75Z" />
    </svg>
  );
}
