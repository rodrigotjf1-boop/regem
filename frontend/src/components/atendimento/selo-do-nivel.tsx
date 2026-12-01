import { CORES_DO_NIVEL, EMOJI_DO_NIVEL, NOME_DO_NIVEL, type Nivel } from '@/lib/triagem';

/**
 * O SELO DO NÍVEL da triagem (protótipo `mockups/regem-triagem-atendimento.html`): a cor com o NOME sempre escrito (TR-1) — a
 * cor nunca vai sozinha; o emoji é decorativo (escondido do leitor de tela). `mini` nas linhas do "Por que" e do histórico.
 */
export function SeloDoNivel({ nivel, tamanho = 'normal' }: { nivel: Nivel; tamanho?: 'normal' | 'mini' | 'grande' }) {
  const t = tamanho === 'mini' ? 'px-1.5 py-0 text-[11px]' : tamanho === 'grande' ? 'px-2.5 py-0.5 text-sm' : 'px-2 py-0.5 text-xs';
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-bold ${t} ${CORES_DO_NIVEL[nivel].selo}`}
      data-nivel={nivel}
    >
      <span aria-hidden="true">{EMOJI_DO_NIVEL[nivel]}</span>
      {NOME_DO_NIVEL[nivel]}
    </span>
  );
}
