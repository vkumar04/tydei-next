import { describe, it, expect } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Field } from "@/components/shared/forms/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

function labelFor(html: string): string | null {
  return /<label[^>]*\sfor="([^"]+)"/.exec(html)?.[1] ?? null
}

function idOf(html: string, tag: string): string | null {
  return new RegExp(`<${tag}[^>]*\\sid="([^"]+)"`).exec(html)?.[1] ?? null
}

describe("Field binds its label to the control", () => {
  it("gives an Input an id and points the label at it", () => {
    const html = renderToStaticMarkup(
      <Field label="Vendor Item #">
        <Input />
      </Field>,
    )
    const forId = labelFor(html)
    expect(forId).toBeTruthy()
    expect(idOf(html, "input")).toBe(forId)
  })

  it("keeps an id the caller set", () => {
    const html = renderToStaticMarkup(
      <Field label="Notes">
        <Textarea id="notes-box" />
      </Field>,
    )
    expect(labelFor(html)).toBe("notes-box")
    expect(idOf(html, "textarea")).toBe("notes-box")
  })

  it("binds the trigger of a Select", () => {
    const html = renderToStaticMarkup(
      <Field label="Status">
        <Select value="active">
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="active">Active</SelectItem>
          </SelectContent>
        </Select>
      </Field>,
    )
    const forId = labelFor(html)
    expect(forId).toBeTruthy()
    expect(idOf(html, "button")).toBe(forId)
  })

  it("uses htmlFor when the control is a custom component", () => {
    const html = renderToStaticMarkup(
      <Field label="Facilities" htmlFor="facility-picker">
        <div id="facility-picker" />
      </Field>,
    )
    expect(labelFor(html)).toBe("facility-picker")
  })

  it("leaves the label unbound when nothing can take an id", () => {
    const html = renderToStaticMarkup(
      <Field label="Summary">
        <span>read only</span>
      </Field>,
    )
    expect(labelFor(html)).toBeNull()
  })
})
