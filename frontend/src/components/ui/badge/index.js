import { cva } from "class-variance-authority";

export { default as Badge } from "./Badge.vue";

export const badgeVariants = cva(
  "min-h-6 gap-1 rounded-md border border-transparent px-2 py-0.5 text-xs font-medium [&>svg]:size-3 group/badge inline-flex w-fit shrink-0 items-center justify-center whitespace-nowrap focus-visible:border-ring aria-invalid:border-destructive [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        ok: "tone-ok",
        success: "tone-ok",
        warn: "tone-warn",
        warning: "tone-warn",
        bad: "tone-bad",
        info: "tone-info",
        violet: "tone-violet",
        neutral: "tone-neutral",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "bg-destructive/10 [a]:hover:bg-destructive/20 focus-visible:ring-destructive/20 text-destructive",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: { variant: "default" },
  },
);
