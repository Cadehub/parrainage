import { ImageResponse } from 'next/og';

export const alt = 'Plateforme Officielle de Parrainage — IUT de Douala • Club GI';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: '#FDF8F9',
          padding: 48,
          fontFamily: 'Georgia, serif',
        }}
      >
        {/* Double bordure institutionnelle */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: '100%',
            height: '100%',
            background: '#FFFFFF',
            border: '3px solid #671B35',
            borderRadius: 16,
            padding: 48,
            boxShadow: '0 10px 30px rgba(103, 27, 53, 0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 12,
                  background: '#671B35',
                  border: '2px solid #D4AF37',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FFFFFF',
                  fontSize: 24,
                  fontWeight: 700,
                }}
              >
                GI
              </div>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 18, fontWeight: 700, color: '#671B35', letterSpacing: 1 }}>
                  UNIVERSITÉ DE DOUALA • IUT
                </span>
                <span style={{ fontSize: 16, color: '#75666D', marginTop: 4 }}>
                  Département de Génie Informatique — Club GI
                </span>
              </div>
            </div>

            <div
              style={{
                background: '#F3E5EA',
                color: '#671B35',
                border: '1px solid #D4AF37',
                borderRadius: 8,
                padding: '8px 18px',
                fontSize: 18,
                fontWeight: 700,
              }}
            >
              Parrainage 2026
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                width: 84,
                height: 5,
                background: '#800020',
                borderRadius: 4,
              }}
            />
            <div style={{ fontSize: 52, fontWeight: 700, color: '#241B1F', lineHeight: 1.15 }}>
              Plateforme Officielle de Parrainage
            </div>
            <div style={{ fontSize: 24, color: '#75666D', lineHeight: 1.4, maxWidth: 920 }}>
              Retrouvez votre parrain ou vos filleuls en quelques instants, entrez en contact et
              téléchargez votre attestation officielle.
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1px solid #E7DCE0',
              paddingTop: 20,
              fontSize: 18,
              color: '#671B35',
            }}
          >
            <span>Plateforme officielle de parrainage</span>
            <span style={{ color: '#9A7418', fontWeight: 700 }}>
              Cohésion • Excellence • Partage
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
