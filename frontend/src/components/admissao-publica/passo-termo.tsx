'use client';

import { Opcoes } from './campos';
import type { Erros, Formulario } from './estado-do-formulario';

// O último passo — "Termo de uso de imagem e voz" (protótipo, linhas 2716–2729; CI-19): opcional de verdade. Dizer não muda
// nada; dizer sim só pede o termo, que chega à parte para assinar.

export function PassoTermo({ f, mudar, erros }: { f: Formulario; mudar: (p: Partial<Formulario>) => void; erros: Erros }) {
  const obrigado = f.sexo === 'F' ? 'Não, obrigada' : f.sexo === 'M' ? 'Não, obrigado' : 'Não quero';
  return (
    <div className="grid gap-4">
      <p className="text-sm">A loja pede para usar fotos e vídeos em que você aparece, nas redes sociais e no cardápio. É você quem decide.</p>
      <ul className="grid gap-1.5 text-sm" aria-label="Como funciona o termo">
        {[
          'Dizer não muda nada no contrato, nas convocações e no pagamento.',
          'Não há pagamento pelo uso.',
          'Vale por 12 meses e acaba antes se o contrato terminar.',
          'Você pode desistir quando quiser; as publicações saem em até 15 dias úteis.',
        ].map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden="true">•</span>
            <span className="min-w-0 break-words">{t}</span>
          </li>
        ))}
      </ul>
      <Opcoes
        nome="ad-termo"
        campo="termoImagem"
        legenda="O termo de imagem e voz"
        opcoes={[
          ['quero', 'Quero receber o termo para assinar'],
          ['nao', obrigado],
        ]}
        valor={f.termo}
        aoMudar={(v) => mudar({ termo: v as Formulario['termo'] })}
        erro={erros.termoImagem}
      />
    </div>
  );
}
