'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { AjustesNaTela, ValoresDosAjustes } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { LinkDoRegem } from './pecas';
import { doErro } from './use-envio';

// PRAZOS E SINDICATO › AJUSTES (protótipo `mockups/regem-prazos-das-pessoas.html`, aba "Ajustes"), só do presidente, no modelo de
// Configurações. O que não se desliga aparece com o cadeado e a frase, e não tem campo nem aqui nem no servidor. A regra da gorjeta é por loja e
// se muda na parte dela. Os avisos saem pelo Mister, e é lá que se liga, desliga e escolhe quem recebe: aqui ficam só os dias de cada um.

const ID = 'prazos-ajustes';
type Chave = keyof ValoresDosAjustes;
/** O select do navegador guarda texto; o servidor lê número. */
const DE_ESCOLHER: ReadonlySet<string> = new Set<Chave>(['avisoDaExperiencia', 'primeiroAvisoDeFerias', 'afastamentoCom', 'feriasJuntas']);
const paraTela = (v: ValoresDosAjustes): Valores => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, DE_ESCOLHER.has(k) ? String(x) : x]));
const paraGravar = (k: string, v: Valor): Valor => (DE_ESCOLHER.has(k) ? Number(v) : v);

const travado = (id: string, rotulo: string, ajuda: string, frase: string): Ajuste => ({
  id,
  rotulo,
  ajuda,
  tipo: 'livre',
  palavras: frase,
  desenhar: () => (
    <span className="inline-flex items-start gap-1.5 text-sm font-semibold">
      <Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
      {frase}
    </span>
  ),
});

/** O aviso do último dia seguro, como está no Mister. Se um dia ele não se desligar, o servidor deixa de dizer onde, e vem o cadeado. */
function doDiaSeguro({ texto, onde }: AjustesNaTela['diaSeguro']): Ajuste {
  const item = travado('segura', 'Último dia seguro da rescisão e das férias', 'Perder um custa um salário. Perder o outro, férias em dobro.', texto);
  if (!onde) return item;
  return {
    ...item,
    palavras: `${texto} Mister`,
    desenhar: () => (
      <span className="block min-w-0 break-words text-sm">
        <b className="block">{texto}</b>
        Muda em <LinkDoRegem onde={onde} />
      </span>
    ),
  };
}

function grupos({ contador, gorjeta, diaSeguro }: AjustesNaTela, aoAbrirAGorjeta: () => void): GrupoDeAjustes[] {
  return [
    {
      titulo: 'Os avisos',
      nota: 'Eles saem pelo Mister, no WhatsApp de quem se ligou a ele. Quem recebe, e se o aviso fica ligado, você escolhe em Mister › Avisos e relatórios. O dia dos afastamentos vale também nesta tela: é nele que a pessoa entra na lista.',
      itens: [
        {
          id: 'avisoDaExperiencia', rotulo: 'Fim da experiência', ajuda: 'Conta do 45º e do 90º dia.', tipo: 'selecao',
          opcoes: [{ v: '15', rotulo: '15 e 5 dias antes' }, { v: '10', rotulo: '10 e 3 dias antes' }, { v: '3', rotulo: 'Só 3 dias antes' }],
        },
        {
          id: 'primeiroAvisoDeFerias', rotulo: 'Primeiro aviso de férias', ajuda: 'Conta do último dia de entregar o papel. Depois vêm mais dois.', tipo: 'selecao',
          opcoes: [{ v: '120', rotulo: '120 dias antes' }, { v: '90', rotulo: '90 dias antes' }, { v: '60', rotulo: '60 dias antes' }],
        },
        {
          id: 'afastamentoCom', rotulo: 'Afastamentos somados', ajuda: 'Do 16º dia em diante, quem paga é a Previdência.', tipo: 'selecao',
          opcoes: [{ v: '10', rotulo: 'No 10º dia' }, { v: '13', rotulo: 'No 13º dia' }],
        },
        { id: 'lembrarDoReajuste', rotulo: 'Lembrar do reajuste', ajuda: '60, 30 e 7 dias antes da data-base.', tipo: 'chave' },
        doDiaSeguro(diaSeguro),
      ],
    },
    {
      titulo: 'Férias',
      itens: [
        { id: 'mostrarOsMeses', rotulo: 'Mostrar os meses de menos movimento', ajuda: 'Pela venda da loja nos últimos 12 meses.', tipo: 'chave' },
        {
          id: 'feriasJuntas', rotulo: 'Pessoas de férias ao mesmo tempo', ajuda: 'Acima disso, a tela avisa antes de você marcar.', tipo: 'selecao',
          opcoes: [{ v: '1', rotulo: '1 por loja' }, { v: '2', rotulo: '2 por loja' }, { v: '0', rotulo: 'Sem limite' }],
        },
      ],
    },
    {
      titulo: 'Gorjeta',
      itens: [
        {
          id: 'gorjetaRegra', rotulo: 'Como dividir, e o que fica na loja', ajuda: 'Nasce sem regra. Tem de ser a da convenção, do acordo ou do contrato.', tipo: 'livre',
          palavras: 'regra horas pontos por igual encargos convenção acordo contrato',
          desenhar: () => (
            <span className="block min-w-0 space-y-2 text-sm">
              {gorjeta.map((l) => (
                <span key={l.id} className="block break-words">
                  <b className="block">{l.loja}</b>
                  {l.texto}
                </span>
              ))}
              <Button type="button" variant="outline" size="sm" className="h-auto min-h-10 whitespace-normal" onClick={aoAbrirAGorjeta}>
                Mudar em Gorjeta
              </Button>
            </span>
          ),
        },
        { id: 'gorjetaPessoaVe', rotulo: 'Cada pessoa vê a parte dela', ajuda: 'Em Meu ponto, depois de fechado o mês. Nunca a de outra pessoa.', tipo: 'chave' },
        travado('gorjetaFechar', 'Fechar o mês', 'Depois de fechado, só reabre com o motivo.', 'Só você, com o PIN'),
      ],
    },
    {
      titulo: 'Quem vê o quê',
      itens: [
        { id: 'gerenciaVe', rotulo: 'A gerência vê os prazos da loja dela', ajuda: 'Sem salário nem custo. Desligado, a tela some do menu dela.', tipo: 'chave' },
        { id: 'gorjetaGerenciaVe', rotulo: 'A gerência vê a parte de cada um na gorjeta', ajuda: 'Desligado, ela confere só as horas e os pontos.', tipo: 'chave' },
        travado('valores', 'Salário, piso e custo de desligar', 'Cada consulta de custo fica anotada.', 'Só o presidente'),
        travado('motivo', 'Motivo de afastamento ou de proteção', 'Doença, gravidez e deficiência são dado sensível.', 'Nunca é perguntado nem guardado'),
      ],
    },
    {
      titulo: 'A contabilidade',
      itens: [
        {
          id: 'contador', rotulo: 'Quem recebe os recados', ajuda: 'O contato é o mesmo de Impostos e obrigações.', tipo: 'livre',
          desenhar: () => (
            <span className="block min-w-0 break-words text-sm">
              <b className="block">{contador.nome ?? 'Ninguém no cadastro ainda'}</b>
              {contador.nome && !contador.temWhatsapp && <span className="block">Falta o WhatsApp.</span>}
              <LinkDoRegem onde={contador.onde} />
            </span>
          ),
        },
        { id: 'prepararRecado', rotulo: 'Preparar o recado de cada prazo', ajuda: 'A renovação, a rescisão e as férias, com as datas.', tipo: 'chave' },
        travado('pin', 'Mandar dado de uma pessoa', 'Nome, salário, datas e a planilha da gorjeta.', 'Sempre com o PIN'),
      ],
    },
  ];
}

/** Sem dizer para onde, volta aos prazos. */
type AoVoltar = (para?: 'gorjeta') => void;

function Quadro({ a, aoTrocar, aoVoltar }: { a: AjustesNaTela; aoTrocar: (a: AjustesNaTela) => void; aoVoltar: AoVoltar }) {
  /** Só o que a pessoa mudou e ainda não gravou: o resto é sempre o que está guardado. */
  const [mudados, setMudados] = useState<Valores>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [saindo, setSaindo] = useState<'prazos' | 'gorjeta' | null>(null);
  // A tela trocou de lugar: quem usa teclado ou leitor de tela começa pelo título dela.
  useEffect(() => document.getElementById(`${ID}-titulo`)?.focus(), []);

  const salvos = paraTela(a.valores);
  const valores = { ...salvos, ...mudados };
  const irPara = (para: 'prazos' | 'gorjeta') => aoVoltar(para === 'gorjeta' ? para : undefined);
  const lista = grupos(a, () => sair('gorjeta'));
  const pendentes = alterados(lista, valores, salvos);
  const sair = (para: 'prazos' | 'gorjeta') => (pendentes.length ? setSaindo(para) : irPara(para));

  const salvar = async () => {
    if (salvando || !pendentes.length) return;
    setSalvando(true);
    setErro('');
    const enviados = mudados;
    try {
      const r = await apiPrazos.gravarAjustes({ versao: a.versao, ...Object.fromEntries(pendentes.map((k) => [k, paraGravar(k, valores[k])])) });
      aoTrocar(r.ajustes);
      // O que mudou enquanto a resposta vinha continua a salvar.
      setMudados((agora) => Object.fromEntries(Object.entries(agora).filter(([k, v]) => enviados[k] !== v)));
      toast.success(pendentes.length === 1 ? 'Ajuste salvo.' : 'Ajustes salvos.');
    } catch (e) {
      const agora = doErro<{ ajustes: AjustesNaTela }>(e).ajustes;
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM' && agora) aoTrocar(agora);
      setErro(handleApiError(e, 'Não consegui salvar agora. Tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => sair('prazos')}>
          <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Voltar aos prazos
        </Button>
        <span className={`min-w-0 break-words text-sm ${texto2}`}>Prazos e sindicato › Ajustes</span>
      </div>
      <Ajustes
        id={ID}
        titulo="Ajustes dos prazos"
        grupos={lista}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, v) => setMudados((m) => ({ ...m, [chave]: v }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setMudados({});
          setErro('');
        }}
        salvando={salvando}
        erro={erro}
      />
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(null)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(null)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={() => irPara(saindo)}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">{pendentes.length === 1 ? 'Um ajuste ainda não foi salvo' : `${pendentes.length} ajustes ainda não foram salvos`}. Se sair agora, a mudança se perde.</p>
        </Dialogo>
      )}
    </>
  );
}

export function AjustesDosPrazos({ presidente, aoVoltar }: { presidente: boolean; aoVoltar: AoVoltar }) {
  if (!presidente)
    return (
      <EmptyState
        icon="🔒"
        title="Estes ajustes são do presidente"
        description='Você vê os prazos da sua loja na parte "Prazos".'
        action={
          <Button type="button" variant="outline" onClick={() => aoVoltar()}>
            Voltar aos prazos
          </Button>
        }
      />
    );
  return <DoPresidente aoVoltar={aoVoltar} />;
}

function DoPresidente({ aoVoltar }: { aoVoltar: AoVoltar }) {
  const leitura = useLeitura<AjustesNaTela>(apiPrazos.ajustes, 0, 'Não consegui ler os ajustes agora.');
  if (leitura.l.tipo === 'ok') return <div className="space-y-4"><Quadro a={leitura.l.v} aoTrocar={leitura.trocar} aoVoltar={aoVoltar} /></div>;
  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => aoVoltar()}>
        <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Voltar aos prazos
      </Button>
      {leitura.l.tipo === 'erro' ? (
        <Card className="p-4">
          <Falhou msg={leitura.l.msg} tentar={leitura.carregar} />
        </Card>
      ) : (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando os ajustes…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
    </div>
  );
}
