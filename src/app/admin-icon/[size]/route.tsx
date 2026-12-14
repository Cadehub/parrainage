import { ImageResponse } from 'next/og';

export async function GET(
  _request: Request,
  context: { params: Promise<{ size: string }> }
) {
  const { size: rawSize } = await context.params;
  const px = rawSize === '512' ? 512 : 192;
  const radius = Math.round(px * 0.22);
  const border = Math.max(4, Math.round(px * 0.035));
  const titleSize = Math.round(px * 0.34);
  const subSize = Math.round(px * 0.11);

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#671B35',
          borderRadius: radius,
          border: `${border}px solid #D4AF37`,
          color: '#FFFFFF',
          fontFamily: 'Georgia, serif',
        }}
      >
        <div style={{ fontSize: titleSize, fontWeight: 700, letterSpacing: -1 }}>GI</div>
        <div
          style={{
            fontSize: subSize,
            fontWeight: 700,
            color: '#D4AF37',
            letterSpacing: 2,
            marginTop: Math.round(px * 0.03),
          }}
        >
          ADMIN
        </div>
      </div>
    ),
    { width: px, height: px }
  );
}
