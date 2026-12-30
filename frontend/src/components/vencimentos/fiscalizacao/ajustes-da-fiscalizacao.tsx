'use client';

import { useEffect, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { ajustesNaTela, corpoDosAjustes, FOLGAS_DA_CONTADORA, FOLGAS_DO_ADVOGADO, type AjustesDaFiscalizacao as OsAjustes, type ComoEstaOAviso } from '@/lib/fiscalizacao';
import { toast } from '@/lib/toast';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { fixo, VistaDosAjustes, type OutraVista } from '../vista-dos-ajustes';

// OS AJUSTES DA FISCALIZAÇÃO (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "Ajustes"), só do presidente. O que é da lei e o que o Regem nunca faz aparecem com o
// cadeado. Os dois avisos se ligam e desligam no Mister, junto dos outros: aqui aparece como cada um está agora.

const ID = 'fiscal-ajustes';
const NO_MISTER = 'Muda em Mister › Avisos e relatórios';

const COMO_ESTA: Record<Exclude<ComoEstaOAviso, 'sempre'>, { valor: string; ajuda: string }> = {
  ligado: { valor: 'Ligado', ajuda: NO_MISTER },
  desligado: { valor: 'Desligado', ajuda: NO_MISTER },
  em_parte: { valor: 'Só de parte das lojas', ajuda: 'Nas outras, o Mister está desligado. Ligue em Visão C&O › Módulos do produto.' },
  nao_chega: { valor: 'Não chega a você', ajuda: 'Quem avisa é o Mister: confira se ele está ligado em Visão C&O › Módulos do produto, e o seu WhatsApp em Mister › Pessoas.' },
};
/** O que se muda em outra tela: a palavra no lugar do controle, sem o cadeado. */
function oAviso(id: string, rotulo: string, como: ComoEstaOAviso): Ajuste {
  if (como === 'sempre') return fixo(id, rotulo, 'Sempre avisa');
  const { valor, ajuda } = COMO_ESTA[como];
  return { id, rotulo, ajuda, tipo: 'livre', desenhar: () => <span className="text-sm font-semibold">{valor}</span> };
}
/** Quem recebe a pasta se muda onde o contato já fica, com o PIN de lá. O pedido de troca que chega por mensagem nunca vale. */
const quemRecebe: Ajuste = {
  id: 'quemRecebe',
  rotulo: 'Quem recebe',
  ajuda: 'O advogado muda em Vencimentos › Caixas do governo › Ajustes. A contabilidade, em Financeiro › Pacote do contador › Ajustes. Pedido de troca que chega por mensagem nunca vale.',
  tipo: 'livre',
  desenhar: () => <span className="text-sm font-semibold">Só o advogado ou a contabilidade</span>,
};
const emDias = (dias: readonly number[]) => dias.map((n) => ({ v: String(n), rotulo: `${n} dias` }));

const osGrupos = (avisos: OsAjustes['avisos']): GrupoDeAjustes[] => [
  {
    titulo: 'Na hora da visita',
    itens: [
      oAviso('avisoDaVisita', 'Avisar você quando o fiscal chegar', avisos.chegada),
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
      oAviso('avisoDoDiaSeguro', 'Aviso no dia seguro', avisos.diaSeguro),
    ],
  },
  {
    titulo: 'A pasta',
    itens: [
      quemRecebe,
      fixo('dadoDeCliente', 'Nome, telefone e endereço de cliente', 'Só se você liberar'),
      fixo('oQueFalta', 'A lista do que falta', 'Só você e quem responde'),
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
  const grupos = osGrupos(dados.avisos);
  const mudaram = alterados(grupos, valores, salvos);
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
    const it = grupos.flatMap((g) => g.itens).find((x) => x.id === id)!;
    const v = valores[id];
    return { id, rotulo: it.rotulo, para: typeof v === 'boolean' ? (v ? 'ligado' : 'desligado') : (it.opcoes?.find((o) => o.v === v)?.rotulo ?? String(v)) };
  });

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes da Fiscalização"
        grupos={grupos}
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
