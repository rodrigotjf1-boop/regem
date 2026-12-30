'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import { ApiError, api, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import type { ContaDeTodoMes, LinhaDeQuemCobra, Nomeado } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { ListaDados, NomeComApoio, Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { DialogoDeQuemCobra, DialogoDeTodoMes } from './dialogos-dos-ajustes';
import { Falhou, useLeitura } from './leitura';
import { TirarDeTodoMes, tituloDoTirar } from './quadros';

// FINANCEIRO › CONTAS A PAGAR › AJUSTES (protótipo `mockups/regem-contas-a-pagar.html`, aba "Ajustes"; CB-7, CB-8, CB-11, CB-12, CB-14 e a
// D-AG-62), só do presidente, no modelo de Configurações: o boleto por foto (o mesmo ajuste de Mister › Avisos e relatórios), quem cobra
// de verdade (as linhas da DMS só para ler, com a fonte; as da loja com o PIN), as contas de todo mês, o arquivo do banco e a busca paga
// — que não estão em uso — e quando sai cada aviso. Cada grupo lê por si: a falha de um não esconde os outros (V37).

/** O pedaço do ajuste da conversa que esta tela usa (`GET /mister/conversa`). */
interface AjusteDaFoto {
  conversa: { documentosLigado?: boolean; documentosModo?: string };
  disponivel?: { documentos?: boolean };
}
/** Sem o corpo esperado, não se sabe o que está gravado: é falha de leitura, nunca "desligado". */
function conferirAFoto(r: unknown): AjusteDaFoto {
  if (!(r as AjusteDaFoto | null)?.conversa) throw new Error('');
  return r as AjusteDaFoto;
}
/** A falha do servidor sem o código do serviço ("Internal server error") não vai à tela: a frase é a daqui, como nas outras leituras. */
const semOTextoCru = (e: unknown): never => {
  throw e instanceof ApiError && e.status >= 500 && (!e.code || e.code === 'INTERNAL_ERROR') ? new Error('') : e;
};
const lerAFoto = async () => conferirAFoto(await api.get('/mister/conversa').catch(semOTextoCru));

const ID = 'contas-ajustes';
const FOTO = 'foto';

export function AjustesDasContas({ aoVoltar }: { aoVoltar: () => void }) {
  const [vezQuem, setVezQuem] = useState(0);
  const [vezMes, setVezMes] = useState(0);
  const foto = useLeitura<AjusteDaFoto>(lerAFoto, 0, 'Não consegui ler este ajuste agora.');
  const quem = useLeitura<{ linhas: LinhaDeQuemCobra[] }>(apiContas.quemCobra, vezQuem, 'Não consegui ler quem cobra agora.');
  const mes = useLeitura<{ lojas: Nomeado[]; contas: ContaDeTodoMes[] }>(apiContas.deTodoMes, vezMes, 'Não consegui ler as contas de todo mês agora.');
  /** `null`: como está gravado. */
  const [sozinho, setSozinho] = useState<boolean | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [saindo, setSaindo] = useState(false);
  const [mudarQuem, setMudarQuem] = useState<LinhaDeQuemCobra | 'nova' | null>(null);
  const [mudarMes, setMudarMes] = useState<ContaDeTodoMes | 'nova' | null>(null);
  const [tirar, setTirar] = useState<ContaDeTodoMes | null>(null);

  // A tela trocou de lugar: quem usa teclado ou leitor de tela começa pelo título dela.
  useEffect(() => document.getElementById(`${ID}-titulo`)?.focus(), []);

  const lida = foto.l.tipo === 'ok' ? foto.l.v : null;
  const lendoFotos = !!lida && lida.conversa.documentosLigado !== false && lida.disponivel?.documentos !== false;
  const gravado = lendoFotos && lida.conversa.documentosModo !== 'perguntar';
  const daFoto: Ajuste = lida
    ? {
        id: FOTO,
        rotulo: 'Entra sozinho na lista, num caso só',
        tipo: 'chave',
        ajuda:
          'Foi você quem mandou, o código de barras confere, e quem recebe é fornecedor do cadastro, com o mesmo CNPJ e um banco que ele já usou. Só anota, com "Desfazer", e nunca paga. Fora disso, ele pergunta.',
        travado: lendoFotos ? undefined : 'O Mister não está lendo boletos por foto. Quem liga é você, em Mister › Avisos e relatórios.',
      }
    : {
        id: FOTO,
        rotulo: 'Entra sozinho na lista, num caso só',
        tipo: 'livre',
        desenhar: () => (foto.l.tipo === 'erro' ? <Falhou msg={foto.l.msg} tentar={foto.carregar} /> : <SkeletonList rows={1} />),
      };

  const linhas = quem.l.tipo === 'ok' ? quem.l.v.linhas : [];
  const contas = mes.l.tipo === 'ok' ? mes.l.v.contas : [];
  const lojas = mes.l.tipo === 'ok' ? mes.l.v.lojas : [];

  const grupos: GrupoDeAjustes[] = [
    { titulo: 'O boleto que você manda por foto', itens: [daFoto] },
    {
      titulo: 'Quem cobra de verdade',
      nota: 'O Regem compara cada cobrança em nome destes com o jeito certo de cobrar. A que chega por outro caminho fica segurada.',
      itens: [
        {
          id: 'quem',
          rotulo: 'Quem cobra de verdade, e por onde',
          tipo: 'livre',
          largo: true,
          palavras: linhas.map((l) => l.nome).join(' '),
          desenhar: () =>
            quem.l.tipo === 'lendo' ? (
              <SkeletonList rows={3} />
            ) : quem.l.tipo === 'erro' ? (
              <Falhou msg={quem.l.msg} tentar={quem.carregar} />
            ) : (
              <div className="space-y-2">
                {quem.l.velha && <Falhou msg={`${quem.l.velha} A lista é a da leitura de antes.`} tentar={quem.carregar} />}
                <ListaDados<LinhaDeQuemCobra>
                  legenda="Quem cobra de verdade, e por onde"
                  linhas={linhas}
                  chave={(l) => l.id}
                  nome={(l) => l.nome}
                  colunas={[
                    { titulo: 'Quem', celula: (l) => <NomeComApoio nome={l.nome} /> },
                    {
                      titulo: 'Como cobra de verdade',
                      inteira: true,
                      celula: (l) => (
                        <span className="block min-w-0 break-words">
                          {l.comoCobra}
                          {l.seguraSeVierPor.length > 0 && <span className={`block text-xs ${texto2}`}>Fica segurada se vier por {emLista(l.seguraSeVierPor)}.</span>}
                        </span>
                      ),
                    },
                    { titulo: 'De onde', inteira: true, celula: (l) => <DeOnde l={l} /> },
                  ]}
                  acoes={(l) => (l.daDms ? [] : [{ rotulo: 'Mudar', icone: Pencil, aoClicar: (x) => setMudarQuem(x) }])}
                />
              </div>
            ),
        },
      ],
      depois: (
        <div className="space-y-2">
          <Button type="button" variant="outline" size="sm" className="h-auto min-h-10 whitespace-normal" onClick={() => setMudarQuem('nova')}>
            ＋ Incluir quem cobra
          </Button>
          <p className={`break-words text-xs ${texto2}`}>As linhas da DMS valem para todas as lojas, com a fonte e o dia em que foi conferida. Incluir e mudar as suas pede o PIN de aprovação.</p>
        </div>
      ),
    },
    {
      titulo: 'Contas de todo mês',
      nota: 'Luz, água, gás e internet já nascem aqui. Tire o que a loja não tem. O Regem aprende o dia de cada uma pelas contas que chegaram.',
      itens: [
        {
          id: 'mes',
          rotulo: 'As contas de todo mês de cada loja',
          tipo: 'livre',
          largo: true,
          palavras: contas.map((c) => c.nome).join(' '),
          desenhar: () =>
            mes.l.tipo === 'lendo' ? (
              <SkeletonList rows={3} />
            ) : mes.l.tipo === 'erro' ? (
              <Falhou msg={mes.l.msg} tentar={mes.carregar} />
            ) : (
              <div className="space-y-2">
                {mes.l.velha && <Falhou msg={`${mes.l.velha} A lista é a da leitura de antes.`} tentar={mes.carregar} />}
                {contas.length === 0 ? (
                  <p className="text-sm">Nenhuma conta de todo mês. O Regem não pergunta por nenhuma.</p>
                ) : (
                  <ListaDados<ContaDeTodoMes>
                    legenda="As contas de todo mês de cada loja"
                    linhas={contas}
                    chave={(c) => c.id}
                    nome={(c) => [c.nome, c.loja].filter(Boolean).join(', ')}
                    colunas={[
                      { titulo: 'Conta', celula: (c) => <NomeComApoio nome={c.nome} apoio={c.empresa} /> },
                      { titulo: 'Loja', celula: (c) => <span className="break-words">{c.loja ?? '—'}</span> },
                      { titulo: 'Costuma chegar até', inteira: true, celula: (c) => <span className="break-words">{c.quando}</span> },
                      { titulo: 'Corta a loja', celula: (c) => (c.corta ? 'Sim' : 'Não') },
                    ]}
                    acoes={() => [
                      { rotulo: 'Mudar', icone: Pencil, aoClicar: (c) => setMudarMes(c) },
                      { rotulo: 'Tirar', icone: Trash2, tom: 'perigo', aoClicar: (c) => setTirar(c) },
                    ]}
                  />
                )}
              </div>
            ),
        },
      ],
      depois: (
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-10 whitespace-normal" disabled={mes.l.tipo !== 'ok'} onClick={() => setMudarMes('nova')}>
          ＋ Incluir conta de todo mês
        </Button>
      ),
    },
    {
      titulo: 'O arquivo do banco (DDA)',
      nota: 'Os boletos emitidos contra o CNPJ da loja, antes de o papel chegar. Não traz água, luz e imposto, e não diz se o boleto já foi pago: a baixa continua vindo do extrato.',
      itens: [
        {
          id: 'dda',
          rotulo: 'O arquivo dos boletos no CNPJ',
          ajuda: 'O Regem ainda não lê esse arquivo. Até lá, o boleto de fornecedor só aparece quando alguém manda a foto ou digita os números.',
          tipo: 'livre',
          desenhar: () => <Selo quebrar>Não está em uso</Selo>,
        },
      ],
    },
    {
      titulo: 'Buscar os boletos pelo CNPJ, sem depender do banco',
      itens: [
        {
          id: 'busca',
          rotulo: 'A busca por uma empresa de fora',
          ajuda: 'Ela busca os boletos no CNPJ da loja, com a loja assinando um termo de adesão. O preço não é público. Liga só com o seu sim, depois de o preço chegar.',
          tipo: 'livre',
          desenhar: () => <Selo quebrar>Desligada</Selo>,
        },
      ],
    },
    { titulo: 'Avisos', itens: AVISOS.map((a): Ajuste => ({ id: a.id, rotulo: a.rotulo, ajuda: a.ajuda, tipo: 'livre', desenhar: () => <QuandoSai a={a} /> })) },
  ];

  const valores = { [FOTO]: sozinho ?? gravado };
  const salvos = { [FOTO]: gravado };
  const pendentes = alterados(grupos, valores, salvos).length;

  const salvar = async () => {
    if (salvando || !pendentes) return;
    const enviado = sozinho;
    setSalvando(true);
    setErro('');
    try {
      // Só o campo que esta tela muda: os outros ajustes da conversa ficam como estão (V16).
      foto.trocar(conferirAFoto(await api.patch('/mister/conversa', { documentosModo: valores[FOTO] ? 'sozinho' : 'perguntar' }).catch(semOTextoCru)));
      // Quem mudou de ideia enquanto a resposta vinha fica com a escolha na tela, por salvar.
      setSozinho((agora) => (agora === enviado ? null : agora));
      toast.success('Ajuste salvo.');
    } catch (e) {
      setErro(handleApiError(e, 'não consegui falar com o Regem.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="outline" size="sm" onClick={() => (pendentes ? setSaindo(true) : aoVoltar())}>
          <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Voltar às contas
        </Button>
        <span className={`min-w-0 break-words text-sm ${texto2}`}>Financeiro › Contas a pagar › Ajustes</span>
      </div>
      <Ajustes
        id={ID}
        titulo="Ajustes das contas a pagar"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, v) => chave === FOTO && setSozinho(!!v)}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setSozinho(null);
          setErro('');
        }}
        salvando={salvando}
        erro={erro}
      />

      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoVoltar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">A mudança no boleto por foto ainda não foi salva. Se sair agora, ela se perde.</p>
        </Dialogo>
      )}
      {mudarQuem && <DialogoDeQuemCobra linha={mudarQuem === 'nova' ? null : mudarQuem} aoFechar={() => setMudarQuem(null)} aoGravar={() => setVezQuem((n) => n + 1)} />}
      {mudarMes && <DialogoDeTodoMes conta={mudarMes === 'nova' ? null : mudarMes} lojas={lojas} aoFechar={() => setMudarMes(null)} aoGravar={() => setVezMes((n) => n + 1)} />}
      {tirar && (
        <TirarDeTodoMes id={tirar.id} titulo={tituloDoTirar([tirar.nome, tirar.loja].filter(Boolean).join(' · '))} aoFechar={() => setTirar(null)} aoTirar={() => setVezMes((n) => n + 1)} />
      )}
    </div>
  );
}

/** "mensagem, telefone ou e-mail" */
const emLista = (partes: readonly string[]): string => (partes.length < 2 ? partes.join('') : `${partes.slice(0, -1).join(', ')} ou ${partes[partes.length - 1]}`);

/** A linha da DMS diz a fonte e o dia em que foi conferida; a da loja, quem pôs, quando e como a pessoa sabe. */
function DeOnde({ l }: { l: LinhaDeQuemCobra }) {
  return (
    <span className="block min-w-0 space-y-0.5 break-words">
      {l.daDms && <Selo quebrar>Da DMS, que mantém</Selo>}
      <span className={`block text-xs ${texto2}`}>{l.deOnde}</span>
      {l.fontes.map((f) => (
        <span key={`${f.codigo}-${f.texto}`} className="block text-xs">
          {f.url && /^https:\/\//.test(f.url) ? (
            <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-block min-h-6 underline">
              {f.texto}
            </a>
          ) : (
            f.texto
          )}
        </span>
      ))}
    </span>
  );
}

interface AvisoDasContas {
  id: string;
  rotulo: string;
  ajuda?: string;
  quando: string;
  obrigatorio?: boolean;
}
const AVISOS: readonly AvisoDasContas[] = [
  { id: 'av-vence', rotulo: 'Vencimento', quando: 'Antes do vencimento, até ela ser paga', ajuda: 'Com quantos dias de antecedência, e para quem, você escolhe em Mister › Avisos e relatórios.' },
  { id: 'av-falta', rotulo: 'Conta de todo mês que não chegou', quando: '3 dias depois do dia em que costuma chegar', ajuda: 'De novo a cada 6 dias, até chegar ou você dizer que não vem mais.' },
  { id: 'av-segurada', rotulo: 'Conta segurada', quando: 'Na hora, para o presidente' },
  { id: 'av-corte', rotulo: 'Aviso de corte', obrigatorio: true, quando: 'Para o presidente e o gerente da loja', ajuda: 'Sai mesmo com os avisos em pausa.' },
  { id: 'av-fornecedor', rotulo: 'A conta de um fornecedor mudou', obrigatorio: true, quando: 'Para todo presidente e o gerente da loja', ajuda: 'Sai mesmo com os avisos em pausa.' },
];
function QuandoSai({ a }: { a: AvisoDasContas }) {
  return (
    <span className="block min-w-0 space-y-1 break-words text-sm">
      {a.obrigatorio && <Selo quebrar>Aviso obrigatório</Selo>}
      <span className="block">{a.quando}</span>
    </span>
  );
}
