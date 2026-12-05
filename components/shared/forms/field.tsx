import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode,
} from "react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectTrigger } from "@/components/ui/select"

interface FieldProps {
  label: string
  error?: string
  required?: boolean
  htmlFor?: string
  children: ReactNode
}

type ControlProps = { id?: string; children?: ReactNode }

const CONTROL_TYPES: ReadonlySet<unknown> = new Set([
  Input,
  Textarea,
  SelectTrigger,
  "input",
  "textarea",
  "select",
])

function bindControl(
  children: ReactNode,
  id: string,
): { children: ReactNode; boundId: string | null } {
  let boundId: string | null = null
  const mapped = Children.map(children, (child) => {
    if (boundId !== null || !isValidElement<ControlProps>(child)) return child
    const element: ReactElement<ControlProps> = child
    if (CONTROL_TYPES.has(element.type)) {
      boundId = element.props.id ?? id
      return element.props.id ? element : cloneElement(element, { id })
    }
    if (element.type === Select) {
      const inner = bindControl(element.props.children, id)
      if (inner.boundId === null) return element
      boundId = inner.boundId
      return cloneElement(element, undefined, inner.children)
    }
    return element
  })
  return { children: mapped, boundId }
}

export function Field({ label, error, required, htmlFor, children }: FieldProps) {
  const generatedId = useId()
  const bound = htmlFor
    ? { children, boundId: htmlFor }
    : bindControl(children, generatedId)
  return (
    <div className="space-y-2">
      <Label htmlFor={bound.boundId ?? undefined}>
        {label}
        {required && <span className="ml-0.5 text-destructive">*</span>}
      </Label>
      {bound.children}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
