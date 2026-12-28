'use client';

import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import {
  ajustesNaTela, corpoDosAjustes, faltaOEmail, FOLGAS, GUARDAS_DO_COMBINADO, MESES_DE_NOVO, POR_ONDE_PEDEM, type AjustesDosDados, type AvisoDoMister,
} from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { DialogoDoContato } from './contato-do-advogado';

// OS AJUSTES (protótipo `mockups/regem-dados-da-loja.html`, "Ajustes"), só do presidente: por onde as pessoas pedem, o cardápio oferecido primeiro, os
// dias de folga, o combinado das câmeras e quem ajuda a decidir se vazar. O que é da lei e o que é de quem decide aparece com o cadeado; o aviso do
// Mister aparece como está agora, e se muda lá. No modelo de Configurações, com a barra do que ainda não foi salvo.

const ID = 'dados-ajustes';

/** O que não muda por aqui: a frase no lugar do controle. */
const fixo = (id: string, rotulo: string, valor: string, ajuda?: string): Ajuste => ({
  id,
  rotulo,
  ajuda,
  tipo: 'livre',
  desenhar: () => (
    <span className="flex items-center gap-2 text-sm font-semibold">
      <Lock className="h-4 w-4 flex-none" aria-hidden="true" />
      <span className="min-w-0">{valor}</span>
    </span>
  ),
});

const COMO_AVISA: Record<Exclude<AvisoDoMister, 'sempre' | null>, string> = {
  ligado: 'Ligado',
  ninguem: 'Ligado, mas ninguém recebe. Ligue o seu WhatsApp em Mister › Pessoas.',
  desligado: 'Desligado',
};
/** Um aviso do Mister, como está agora. O cadeado é só do que ninguém desliga; os outros se mudam na tela do Mister. */
const doMister = (id: string, rotulo: string, como: AvisoDoMister, ajuda: string): Ajuste =>
  como === 'sempre'
    ? fixo(id, rotulo, 'Sempre avisa', ajuda)
    : {
        id,
        rotulo,
        ajuda: `${ajuda} Muda em Mister › Avisos e relatórios.`,
        tipo: 'livre',
        desenhar: () => <span className="block min-w-0 text-sm font-semibold">{como ? COMO_AVISA[como] : 'Não consegui ler agora'}</span>,
      };

const gruposDe = (a: AjustesDosDados, porOnde: string, aoVerOContato: () => void): GrupoDeAjustes[] => [
  {
    titulo: 'Pedidos',
    itens: [
      {
        id: 'porOnde',
        rotulo: 'Por onde as pessoas pedem',
        ajuda: 'Aparece no cardápio e na página de vagas. O WhatsApp é o de Configurações › Loja.',
        tipo: 'selecao',
        opcoes: POR_ONDE_PEDEM.map((o) => ({ v: o.v, rotulo: o.rotulo })),
      },
      ...(porOnde === 'whatsapp' ? [] : [{ id: 'email', rotulo: 'O e-mail da loja', ajuda: 'Quem pede vê este endereço.', tipo: 'texto', entrada: 'email', maximo: 120 } satisfies Ajuste]),
      {
        id: 'oferecerCardapio',
        rotulo: 'Oferecer primeiro o cardápio',
        ajuda: 'O cliente apaga sozinho, na hora. Se não quiser, vira pedido.',
        tipo: 'chave',
      },
      {
        id: 'folgaDias',
        rotulo: 'Dias de folga antes do último',
        ajuda: 'É o dia seguro: o aviso sai nele.',
        tipo: 'selecao',
        opcoes: FOLGAS.map((n) => ({ v: String(n), rotulo: `${n} dias` })),
      },
      fixo('diasDaLei', 'Prazo que ele conta', `${a.diasDaLei} dias`, 'Mesmo que a empresa pequena possa ter o dobro.'),
    ],
  },
  {
    titulo: 'Câmeras',
    itens: [
      {
        id: 'guardaImagemDias',
        rotulo: 'Guardar as imagens por',
        ajuda: 'O combinado. Quem ajusta o gravador é a loja.',
        tipo: 'selecao',
        opcoes: GUARDAS_DO_COMBINADO.map((n) => ({ v: String(n), rotulo: `${n} dias` })),
      },
      {
        id: 'perguntarMeses',
        rotulo: 'Perguntar de novo a cada',
        ajuda: 'Se as câmeras, a placa e quem vê ainda são os mesmos.',
        tipo: 'selecao',
        opcoes: MESES_DE_NOVO.map((n) => ({ v: String(n), rotulo: `${n} meses` })),
      },
      fixo('ondeNunca', 'Banheiro, vestiário e provador', 'Nunca'),
    ],
  },
  {
    titulo: 'Se vazar',
    itens: [
      doMister('avisaDoCaso', 'Avisar você na hora', a.avisa.caso, 'Quando alguém da loja abre um caso. No seu horário de ficar quieto, logo depois dele.'),
      {
        id: 'advogado',
        rotulo: 'Quem ajuda a decidir',
        ajuda: 'O contato é o mesmo de Vencimentos.',
        tipo: 'livre',
        desenhar: () => (
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <span className="min-w-0 break-words font-semibold">{a.advogado ? (a.advogado.nome ?? 'Cadastrado, sem o nome') : 'Ninguém ainda'}</span>
            <Button type="button" size="sm" variant="outline" onClick={aoVerOContato}>
              {a.advogado ? 'Ver o contato' : 'Cadastrar'}
            </Button>
          </span>
        ),
      },
      fixo('registroDoCaso', 'Guardar o registro do que aconteceu', '5 anos', 'Vale também para o caso em que a loja decide não avisar.'),
    ],
  },
  {
    titulo: 'Cópia de segurança',
    itens: [doMister('avisaDaCopia', 'Avisar se a cópia parar', a.avisa.copia, 'Depois de 48 horas sem uma cópia conferida.')],
  },
  {
    titulo: 'Gerente',
    itens: [
      { id: 'gerenteCameras', rotulo: 'Cuida das câmeras da loja dele', ajuda: 'Diz onde tem câmera e acerta o que falta. Desligado, só o presidente.', tipo: 'chave' },
      fixo('quemDecide', 'Ver, entregar ou apagar dado de alguém', 'Só presidente e C&O'),
    ],
  },
];

export function AjustesDosDados({ aoMudarPendentes }: { aoMudarPendentes: (n: number) => void }) {
  const leitura = useLeitura<AjustesDosDados>(() => apiDados.ajustes(), 'ajustes');
  const [gravados, setGravados] = useState<AjustesDosDados | null>(null);
  return (
    <Parte leitura={leitura} oQue="os ajustes dos pedidos de dados">
      {(lidos) => <Formulario dados={gravados ?? lidos} aoGravar={setGravados} aoMudarPendentes={aoMudarPendentes} />}
    </Parte>
  );
}

function Formulario({ dados, aoGravar, aoMudarPendentes }: { dados: AjustesDosDados; aoGravar: (d: AjustesDosDados) => void; aoMudarPendentes: (n: number) => void }) {
  const salvos: Valores = ajustesNaTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [conferindo, setConferindo] = useState(false);
  const [noContato, setNoContato] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const grupos = gruposDe(dados, String(valores.porOnde), () => setNoContato(true));
  const mudaram = alterados(grupos, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => aoMudarPendentes(pendentes), [pendentes, aoMudarPendentes]);

  const aoTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  /** Outra pessoa salvou no meio: os de agora entram, e o que esta pessoa mexeu continua na tela para ela conferir e salvar de novo. */
  const relerOsDeAgora = async () => {
    const novos = await apiDados.ajustes();
    aoGravar(novos);
    setValores((agora) => valoresDepoisDeSalvar(salvos, agora, ajustesNaTela(novos)));
  };
  const salvar = async () => {
    if (salvando || !pendentes) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiDados.salvarAjustes(corpoDosAjustes(valores, mudaram, dados.versao));
      aoGravar(novos);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
      toast.success('Ajustes salvos.');
      setTimeout(aoTitulo, 0);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui salvar os ajustes agora. Tente de novo.'));
      if (e instanceof ApiError && e.code === 'MUDOU') await relerOsDeAgora().catch(() => undefined);
    } finally {
      setConferindo(false);
      setSalvando(false);
    }
  };
  const itens = grupos.flatMap((g) => g.itens);
  const mudancas = mudaram.map((id) => {
    const it = itens.find((x) => x.id === id)!;
    const v = valores[id];
    return { id, rotulo: it.rotulo, para: typeof v === 'boolean' ? (v ? 'ligado' : 'desligado') : (it.opcoes?.find((o) => o.v === v)?.rotulo ?? String(v)) };
  });

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes"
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
        erros={{ email: faltaOEmail(valores) || undefined }}
      />
      {dados.quem && dados.quando && (
        <p className={`mt-3 text-xs ${texto2}`}>
          Última mudança: {dados.quem}, em {dados.quando}.
        </p>
      )}
      {noContato && (
        <DialogoDoContato
          aoFechar={() => setNoContato(false)}
          aoSalvar={(c) => {
            aoGravar({ ...dados, advogado: { nome: c.escritorio } });
            setNoContato(false);
          }}
        />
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
          {mudaram.includes('folgaDias') && <p className={`mt-3 text-sm ${texto2}`}>Vale também para os pedidos que já chegaram, menos os de gravação.</p>}
          {mudaram.includes('guardaImagemDias') && <p className={`mt-3 text-sm ${texto2}`}>O Regem não mexe no gravador. A loja que guarda mais do que isso aparece em Câmeras, para acertar.</p>}
        </Dialogo>
      )}
    </>
  );
}
