'use client';

import { comoPagarAGuia, deOndeVeioAGuia, quemEQuando, TOM_DO_CONFERE, tomDaGuia, type GuiaNaTela, type LinhaDaComparacao } from '@/lib/agenda-obrigacoes';
import { diaBr, emReais } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ListaDados, Selo, texto2 } from '@/components/ui/lista';
import { Faixa, Par, Pares } from '../contas/pecas';
import { VerArquivo } from './arquivo';

// UMA GUIA CONTRA A AGENDA, linha por linha (protótipo `mockups/regem-agenda-obrigacoes.html`, "A guia e o pagamento"): o que ela diz ao lado
// do que a agenda espera, e o porquê quando alguma coisa não bate. A conferência é do servidor. O código para pagar só aparece depois de
// lançada: antes do PIN, a pessoa lê a comparação, e não o código.

function Codigo({ titulo, codigo, dica }: { titulo: string; codigo: string; dica: string }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(codigo);
      toast.success('Copiado. Agora é só colar no aplicativo do banco.');
    } catch {
      toast.error('Não consegui copiar daqui. Selecione o código na tela e copie.');
    }
  };
  return (
    <div className="min-w-0 space-y-2 rounded-md border border-border bg-secondary p-3 text-sm">
      <p className="font-semibold">{titulo}</p>
      <p className="break-all font-mono text-xs">{codigo}</p>
      <p className={`break-words text-xs ${texto2}`}>{dica}</p>
      <Button type="button" size="sm" variant="outline" onClick={() => void copiar()}>
        Copiar
      </Button>
    </div>
  );
}

export function AGuia({ g, soPix, children }: { g: GuiaNaTela; soPix: boolean; children?: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-4" data-guia={g.situacao} data-confere={g.confere}>
      <Faixa tom={tomDaGuia(g)} titulo={g.titulo}>
        {g.texto}
      </Faixa>
      <Pares>
        <Par rotulo="Valor">{g.valorCentavos !== null ? emReais(g.valorCentavos) : 'Não veio na guia'}</Par>
        <Par rotulo="Vence">{g.vencimento ? diaBr(g.vencimento) : 'Não veio na guia'}</Par>
        {g.quemRecebe && <Par rotulo="Quem recebe">{g.quemRecebe}</Par>}
        <Par rotulo="Como pagar">{comoPagarAGuia(g, soPix)}</Par>
        <Par rotulo="De onde veio">
          {deOndeVeioAGuia(g)}
          {g.fotoRef && (
            <span className="block">
              <VerArquivo url={g.fotoRef}>Ver a guia</VerArquivo>
            </span>
          )}
        </Par>
        {g.confirmada && <Par rotulo="O contador confirmou">Anotado {quemEQuando(g.confirmada)}</Par>}
      </Pares>
      <div className="min-w-0 space-y-2">
        <h4 className="font-display text-sm font-bold">Conferido com a agenda</h4>
        <ListaDados<LinhaDaComparacao>
          legenda="A guia ao lado do que a agenda espera"
          linhas={g.comparacao}
          chave={(l) => l.oQue}
          nome={(l) => l.titulo}
          colunas={[
            { titulo: 'O quê', celula: (l) => <span className="font-semibold">{l.titulo}</span> },
            { titulo: 'Na guia', inteira: true, celula: (l) => <span className={cn('break-words', l.confere === 'nao' && 'rounded bg-destructive/15 px-1 font-bold')}>{l.naGuia}</span> },
            { titulo: 'Na agenda', inteira: true, celula: (l) => <span className="break-words">{l.naAgenda}</span> },
            {
              titulo: 'Confere?',
              celula: (l) => (
                <Selo tom={TOM_DO_CONFERE[l.confere]} quebrar>
                  {l.resposta}
                </Selo>
              ),
            },
          ]}
        />
      </div>
      {g.paraPagar?.pixCopiaECola && <Codigo titulo="Pix copia e cola" codigo={g.paraPagar.pixCopiaECola} dica="Confira no banco quem recebe antes de confirmar. O Regem não paga." />}
      {g.paraPagar?.linhaDigitavel && <Codigo titulo="Código de barras" codigo={g.paraPagar.linhaDigitavel} dica="Os dígitos conferem. Confira no banco quem recebe antes de confirmar. O Regem não paga." />}
      {children}
    </div>
  );
}
