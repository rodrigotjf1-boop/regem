'use client';

import { useEffect, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { ajustesNaTela, corpoDosAjustes, FOLGAS_DA_CONTADORA, FOLGAS_DO_ADVOGADO, type AjustesDaFiscalizacao as OsAjustes } from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { fixo, VistaDosAjustes, type OutraVista } from '../vista-dos-ajustes';

// OS AJUSTES DA FISCALIZAÇÃO (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "Ajustes"), só do presidente. O que é da lei e o que o Regem nunca faz aparecem com o
// cadeado. Os dois avisos se ligam e desligam no Mister, junto dos outros.

const ID = 'fiscal-ajustes';
const NO_MISTER = 'Muda em Mister › Avisos e relatórios';

/** O que se muda em outra tela: a frase no lugar do controle, sem o cadeado. */
const noMister = (id: string, rotulo: string): Ajuste => ({ id, rotulo, ajuda: NO_MISTER, tipo: 'livre', desenhar: () => <span className="text-sm font-semibold">Ligado</span> });
const emDias = (dias: readonly number[]) => dias.map((n) => ({ v: String(n), rotulo: `${n} dias` }));

const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'Na hora da visita',
    itens: [
      noMister('avisoDaVisita', 'Avisar você quando o fiscal chegar'),
      { id: 'avisarAdvogado', rotulo: 'Avisar também o advogado', ajuda: 'Só que o fiscal está na loja, sem papel nenhum. O recado sai pronto, e quem manda é você.', tipo: 'chave' },
      { id: 'gerentePapeis', rotulo: 'O gerente abre os papéis para mostrar', ajuda: 'Licença, planilha, procedimentos e os outros da lista. Contrato e seguro, nunca.', tipo: 'chave' },
      { id: 'lembrarFotos', rotulo: 'Lembrar de fotografar o que ele olhar', tipo: 'chave' },
    ],
  },
  {
    titulo: 'Prazos',
    itens: [
      fixo('qualPrazo', 'Qual prazo vale', 'O do papel', 'A tabela das leis só confere e avisa se for diferente.'),
      { id: 'advogado', rotulo: 'Dias que o advogado precisa', ajuda: 'O dia seguro é o último menos estes dias.', tipo: 'selecao', opcoes: emDias(FOLGAS_DO_ADVOGADO) },
      { id: 'contadora', rotulo: 'Dias que a contabilidade precisa', ajuda: 'Vale também para o papel que a própria loja responde.', tipo: 'selecao', opcoes: emDias(FOLGAS_DA_CONTADORA) },
      noMister('avisoDoDiaSeguro', 'Aviso no dia seguro'),
    ],
  },
  {
    titulo: 'Gerente',
    itens: [
      { id: 'gerenteVisitas', rotulo: 'Vê as visitas da loja dele, sem o papel', tipo: 'chave' },
      fixo('quemVe', 'Auto, valor da multa e defesa', 'Só presidente e C&O'),
    ],
  },
  { titulo: 'O que ele nunca faz', itens: [fixo('nuncaFaz', 'Assinar, entregar a defesa ou pagar', 'Não faz')] },
];
const ITENS = GRUPOS.flatMap((g) => g.itens);

export function AjustesDaFiscalizacao({ voltar, aoVoltar, aoSalvar, outra }: {
  voltar: string;
  aoVoltar: () => void;
  /** Os dias de folga mudam as datas: as listas leem de novo. */
  aoSalvar: () => void;
  outra?: OutraVista;
}) {
  const leitura = useLeitura<OsAjustes>(() => apiFiscal.ajustes(), 'ajustes-da-fiscalizacao');
  const [gravados, setGravados] = useState<OsAjustes | null>(null);
  return (
    <VistaDosAjustes voltar={voltar} aoVoltar={aoVoltar} outra={outra}>
      {(aoMudarPendentes) => (
        <Parte leitura={leitura} oQue="os ajustes da fiscalização">
          {(lidos) => <Formulario dados={gravados ?? lidos} aoGravar={setGravados} aoSalvar={aoSalvar} aoMudarPendentes={aoMudarPendentes} />}
        </Parte>
      )}
    </VistaDosAjustes>
  );
}

function Formulario({ dados, aoGravar, aoSalvar, aoMudarPendentes }: { dados: OsAjustes; aoGravar: (d: OsAjustes) => void; aoSalvar: () => void; aoMudarPendentes: (n: number) => void }) {
  const salvos: Valores = ajustesNaTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [conferindo, setConferindo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(GRUPOS, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => aoMudarPendentes(pendentes), [pendentes, aoMudarPendentes]);

  const aoTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  /** Outra pessoa salvou no meio: os de agora entram, e o que esta pessoa mexeu continua na tela para ela conferir e salvar de novo. */
  const relerOsDeAgora = async () => {
    const novos = await apiFiscal.ajustes();
    aoGravar(novos);
    setValores((agora) => valoresDepoisDeSalvar(salvos, agora, ajustesNaTela(novos)));
  };
  const salvar = async () => {
    if (salvando || !pendentes) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiFiscal.salvarAjustes(corpoDosAjustes(enviados, mudaram, dados.versao));
      aoGravar(novos);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
      toast.success('Ajustes salvos.');
      aoSalvar();
      setTimeout(aoTitulo, 0);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui salvar os ajustes agora. Tente de novo.'));
      if (e instanceof ApiError && e.code === 'MUDOU') await relerOsDeAgora().catch(() => undefined);
    } finally {
      setConferindo(false);
      setSalvando(false);
    }
  };
  const mudancas = mudaram.map((id) => {
    const it = ITENS.find((x) => x.id === id)!;
    const v = valores[id];
    return { id, rotulo: it.rotulo, para: typeof v === 'boolean' ? (v ? 'ligado' : 'desligado') : (it.opcoes?.find((o) => o.v === v)?.rotulo ?? String(v)) };
  });

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes da Fiscalização"
        grupos={GRUPOS}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
        aoSalvar={() => setConferindo(true)}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
          aoTitulo();
        }}
        salvando={salvando}
        erro={erro}
      />
      {dados.quem && dados.quando && (
        <p className={`mt-3 text-xs ${texto2}`}>
          Última mudança: {dados.quem}, em {dados.quando}.
        </p>
      )}
      {conferindo && (
        <Dialogo
          titulo="Salvar as alterações?"
          aoFechar={() => setConferindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setConferindo(false)}>
                Voltar
              </Button>
              <Button type="button" data-foco-inicial disabled={salvando} onClick={() => void salvar()}>
                {salvando ? 'Salvando…' : 'Salvar'}
              </Button>
            </>
          }
        >
          <ul className="space-y-2 text-sm">
            {mudancas.map((m) => (
              <li key={m.id}>
                <b>{m.rotulo}</b>: {m.para}
              </li>
            ))}
          </ul>
          {(mudaram.includes('advogado') || mudaram.includes('contadora')) && <p className={`mt-3 text-sm ${texto2}`}>Vale também para os papéis que ainda estão com o prazo correndo.</p>}
        </Dialogo>
      )}
    </>
  );
}
