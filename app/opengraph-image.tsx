import { ImageResponse } from "next/og"

export const alt = "TYDEi — Healthcare Contract & Rebate Intelligence"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

export default function OgImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "80px",
          background: "#161b20",
          color: "#e5e7eb",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <div
            style={{
              width: 96,
              height: 96,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "#cc3a1f",
              color: "#ffffff",
              fontSize: 56,
              fontWeight: 700,
              borderRadius: 24,
            }}
          >
            T
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 44, fontWeight: 700, color: "#ffffff" }}>
              TYDEi
            </span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            fontSize: 72,
            fontWeight: 500,
            color: "#ffffff",
            marginTop: 56,
            lineHeight: 1.1,
            maxWidth: 900,
          }}
        >
          Contract software for surgical facilities and device vendors
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 30,
            color: "#9ca3af",
            marginTop: 28,
            maxWidth: 920,
          }}
        >
          Rebate tracking, case margins and contract terms for surgical facilities
        </div>
      </div>
    ),
    { ...size },
  )
}
