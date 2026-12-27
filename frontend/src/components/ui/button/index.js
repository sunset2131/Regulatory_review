import { cva } from "class-variance-authority"

export { default as Button } from "./Button.vue"

// 与 shadcn-vue 的变体名称保持一致。可读的对比度、键盘焦点和触屏尺寸由全局主题提供。
export const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-transparent bg-clip-padding text-sm font-medium select-none aria-invalid:border-destructive disabled:opacity-55 aria-disabled:opacity-55 aria-disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-xs enabled:hover:bg-[var(--color-primary-dark)] enabled:active:bg-[var(--color-primary-active)]",
        outline: "border-[var(--color-hair-strong)] bg-background text-secondary-foreground shadow-xs enabled:hover:border-[var(--color-control)] enabled:hover:bg-muted aria-expanded:bg-muted",
        secondary: "bg-secondary text-secondary-foreground enabled:hover:bg-[var(--color-pressed)] aria-expanded:bg-accent",
        ghost: "text-secondary-foreground enabled:hover:bg-muted enabled:hover:text-foreground aria-expanded:bg-muted",
        destructive: "border-[var(--color-bad-border)] bg-[var(--color-bad-soft)] text-destructive enabled:hover:bg-[var(--red-100)]",
        link: "text-accent-foreground underline-offset-4 enabled:hover:underline",
        panel: "border-border bg-card text-card-foreground rounded-xl shadow-[var(--shadow-card)] enabled:hover:border-[var(--color-control)] enabled:hover:bg-[var(--color-canvas)]",
      },
      size: {
        default: "min-h-9 gap-1.5 px-3.5 py-1.5 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3",
        xs: "min-h-7 gap-1 px-2 text-xs [&_svg:not([class*=size-])]:size-3.5",
        sm: "min-h-8 gap-1.5 px-2.5 py-1 text-[0.8125rem] [&_svg:not([class*=size-])]:size-3.5",
        lg: "min-h-11 gap-2 px-5 py-2",
        icon: "size-9",
        "icon-xs": "size-7 [&_svg:not([class*=size-])]:size-3.5",
        "icon-sm": "size-8",
        "icon-lg": "size-11 [&_svg:not([class*=size-])]:size-5",
        block: "min-w-0 flex-col items-stretch whitespace-normal text-left [&_svg:not([class*=size-])]:size-5",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
)
