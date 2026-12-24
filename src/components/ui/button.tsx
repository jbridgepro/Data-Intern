import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow,scale] active:scale-[0.97] active:duration-100 aria-disabled:cursor-not-allowed disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow hover:bg-primary-hover",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive-hover",
        outline:
          "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        xs: "h-6 rounded-md px-2 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>

/** An icon has no text, so an icon button must say what it does. */
type ButtonLabel =
  | { size?: Exclude<ButtonSize, "icon"> | null }
  | { size: "icon"; "aria-label"?: string }
  | { size: "icon"; title: string }

export type ButtonProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "size"
> &
  Pick<VariantProps<typeof buttonVariants>, "variant"> &
  ButtonLabel & {
    asChild?: boolean
    /**
     * Work is in progress. Shows a spinner over the label without changing the width, and
     * ignores clicks. The button keeps focus, which `disabled` would drop.
     */
    loading?: boolean
  }

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    { className, variant, size, asChild = false, loading = false, onClick, children, ...props },
    ref
  ) => {
    return (
      <button
        className={cn(buttonVariants({ variant, size, className }), loading && "relative")}
        ref={ref}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        {...props}
        onClick={
          loading
            ? (e) => {
                // Also stops a submit button from submitting twice
                e.preventDefault()
                e.stopPropagation()
              }
            : onClick
        }
      >
        {loading ? (
          <>
            {/* Transparent rather than removed: it holds the width and stays the button's name */}
            <span className="inline-flex items-center justify-center gap-[inherit] opacity-0">
              {children}
            </span>
            <span className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="animate-spin" aria-hidden="true" />
            </span>
          </>
        ) : (
          children
        )}
      </button>
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }
