'use client';

import { CLASSE_DO_CAMPO, Campo, Marcar, Opcoes, descritoPor, Erro } from './campos';
import { TIPOS_DA_CHAVE, type Erros, type Formulario } from './estado-do-formulario';
import type { TipoDaChavePix } from '@/lib/api-admissao-publica';

// Passo 3 — "Sua chave Pix" (protótipo, linhas 2704–2712; só no intermitente — na CLT o salário sai pela folha e o passo
// some). A chave tem de ser da pessoa, no CPF dela; o consentimento é o que a CLT pede para pagar em conta (art. 464).

const AJUDA: Record<TipoDaChavePix, { modo: 'tel' | 'numeric' | 'email' | 'text'; exemplo: string }> = {
  celular: { modo: 'tel', exemplo: '(21) 99999-1234' },
  cpf: { modo: 'numeric', exemplo: 'O mesmo CPF do passo 1' },
  email: { modo: 'email', exemplo: 'voce@exemplo.com' },
  aleatoria: { modo: 'text', exemplo: '32 letras e números com 4 traços' },
};

export function PassoPix({ f, mudar, erros }: { f: Formulario; mudar: (p: Partial<Formulario>) => void; erros: Erros }) {
  const ajuda = f.pixTipo ? AJUDA[f.pixTipo] : null;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-foreground/75">O pagamento de cada dia trabalhado vai para esta chave. Ela tem de ser sua, cadastrada no seu CPF.</p>
      <Opcoes
        nome="ad-pix-tipo"
        campo="pix.tipo"
        legenda="Tipo da chave"
        opcoes={TIPOS_DA_CHAVE}
        valor={f.pixTipo}
        aoMudar={(v) => mudar({ pixTipo: v as TipoDaChavePix, pixChave: v === 'cpf' ? f.cpf : '' })}
        erro={erros['pix.tipo'] ?? erros.pix}
      />
      {f.pixTipo && ajuda && (
        <Campo id="ad-pix-chave" campo="pix.chave" rotulo="Chave" dica={ajuda.exemplo} erro={erros['pix.chave']}>
          <input
            id="ad-pix-chave"
            className={`${CLASSE_DO_CAMPO} font-mono`}
            type={f.pixTipo === 'email' ? 'email' : 'text'}
            inputMode={ajuda.modo}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={77}
            value={f.pixChave}
            onChange={(e) => mudar({ pixChave: e.target.value })}
            aria-invalid={erros['pix.chave'] ? true : undefined}
            aria-describedby={descritoPor('ad-pix-chave', true, erros['pix.chave'])}
          />
        </Campo>
      )}
      <div data-campo="pix.consentimento">
        <Marcar
          id="ad-pix-consentimento"
          marcado={f.pixConsentimento}
          aoMudar={(v) => mudar({ pixConsentimento: v })}
          invalido={!!erros['pix.consentimento']}
        >
          Quero receber os pagamentos por Pix nesta chave, numa conta em meu nome.
        </Marcar>
        <p className="text-xs text-foreground/75">
          A lei pede o seu consentimento para pagar em conta (CLT, art. 464). Chave de outra pessoa não serve: o pagamento para.
        </p>
        <Erro id="ad-pix-consentimento-erro" texto={erros['pix.consentimento']} />
      </div>
    </div>
  );
}
