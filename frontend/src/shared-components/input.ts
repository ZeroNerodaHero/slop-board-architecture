export const INPUT =
  'w-full rounded-control border border-primaryStroke bg-background px-2.5 py-[calc(3px+0.125em)] text-base leading-[1.125] text-textPrimary placeholder:text-textTertiary focus:border-primaryBlue disabled:opacity-40 max-md:min-h-10 max-md:text-[length:max(1rem,16px)]';

export const PREFIX_TAG = 'flex shrink-0 items-center justify-center font-code text-xs font-bold transition-colors duration-200';

export const PREFIX_TONE = { empty: 'bg-backgroundTertiary text-textTertiary', filled: 'bg-primaryBlue text-background', bad: 'bg-decrease text-background' } as const;

export const CONTROL_HEIGHT = 'h-7 max-md:h-11 slim:h-9';

export const SLIM_TAP = 'slim:relative slim:after:absolute slim:after:inset-x-0 slim:after:-inset-y-[5px]';

export const INPUT_BUTTON = 'px-3 py-[3px] text-base leading-snug max-md:min-h-10';

export const PILL =
  'bubble:gap-1 bubble:rounded-control bubble:border bubble:border-primaryStroke bubble:bg-background bubble:p-1 bubble:focus-within:border-primaryBlue bubble:max-md:p-[3px]';

export const IN_PILL = 'bubble:border-transparent bubble:bg-transparent bubble:max-md:min-h-8';

export const FIELD_TAP = 'max-md:-my-0.5 max-md:py-0.5 bubble:max-md:-my-1.5 bubble:max-md:py-1.5';

export const FIELD_BOX = 'max-md:relative max-md:isolate max-md:min-h-10 max-md:after:absolute max-md:after:-inset-0.5 max-md:after:-z-10';

export const FIELD_BUTTON =
  'max-md:relative max-md:h-10 max-md:min-h-0 max-md:after:absolute max-md:after:-inset-[3px] bubble:max-md:h-8 bubble:max-md:after:-inset-x-[3px] bubble:max-md:after:-inset-y-[7px]';

export const COMPOSER_SLOT =
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none bubble:hover:bg-backgroundTertiary bubble:focus-visible:border-primaryBlue';

export const FIELD_BUTTON_SQUARE = 'max-md:w-10 max-md:min-w-10 bubble:max-md:w-8 bubble:max-md:min-w-8';
