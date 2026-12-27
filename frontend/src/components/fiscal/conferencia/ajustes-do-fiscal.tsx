'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura, type Leitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import {
  HORA_DA_CONFERENCIA,
  ajustesNaTela,
  corpoDosAjustes,
  type AjustesLidos,
  type RegrasDaConferencia,
} from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Fontes } from './fontes';

// NOTAS FISCAIS › AJUSTES (protótipo `mockups/regem-fiscal-do-restaurante.html`, FR-4, FR-11 e FR-12), só do presidente. No modelo de
// Configurações, com a barra do que ainda não foi salvo. Só o que mudou vai ao servidor (V16): dois presidentes na tela não se desfazem.
// O contador é o do cadastro da empresa (o do fechamento do ponto), e o que não muda aqui aparece só para ler: quem corrige e as regras.

const ID = 'fiscal-ajustes';

export function AjustesDoFiscal({ aoMudarPendentes }: {
  /** Quantas alterações ainda não foram salvas: a faixa das partes não deixa sair com elas. */
  aoMudarPendentes: (n: number) => void;
}) {
  const leitura = useLeitura<AjustesLidos>(() => apiConferenciaFiscal.ajustes(), 'ajustes');
  const regras = useLeitura<RegrasDaConferencia>(() => apiConferenciaFiscal.regras(), 'regras');
  const [gravados, setGravados] = useState<AjustesLidos | null>(null);
  return (
    <Parte leitura={leitura} oQue="os ajustes do fiscal">
      {(lidos) => <Formulario dados={gravados ?? lidos} regras={regras} aoSalvo={setGravados} aoMudarPendentes={aoMudarPendentes} />}
    </Parte>
  );
}

/** O que esta tela só mostra: a frase no lugar do controle. */
const soParaLer = (id: string, rotulo: string, texto: string, ajuda?: string): Ajuste => ({
  id,
  rotulo,
  ajuda,
  tipo: 'livre',
  desenhar: () => <span className="block text-sm font-semibold">{texto}</span>,
});

function Formulario({ dados, regras, aoSalvo, aoMudarPendentes }: {
  dados: AjustesLidos;
  regras: Leitura<RegrasDaConferencia>;
  aoSalvo: (d: AjustesLidos) => void;
  aoMudarPendentes: (n: number) => void;
}) {
  const salvos: Valores = ajustesNaTela(dados.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const irPara = useLevarOFoco();
  const { contador, marco } = dados;

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'O que conferir',
      itens: [
        soParaLer('todos', 'Todos os produtos à venda', `Todo dia, ${HORA_DA_CONFERENCIA}`, 'E na hora em que alguém cadastra ou muda um produto.'),
        { id: 'avisarTrava', rotulo: 'Avisar o produto novo que trava a nota', ajuda: 'No mesmo dia, antes da primeira nota recusada.', tipo: 'chave' },
        { id: 'avisarNaoCombina', rotulo: 'Avisar o que não combina', ajuda: 'Junto, uma vez por semana. Não trava a nota.', tipo: 'chave' },
      ],
    },
    {
      titulo: 'O contador',
      itens: [
        {
          id: 'contador',
          rotulo: 'Quem recebe a lista',
          ajuda: contador.nome ? `${contador.nome}. O mesmo contato do fechamento do ponto.` : 'O contador ainda não está no cadastro. É o mesmo contato do fechamento do ponto.',
          palavras: 'contabilidade telefone whatsapp',
          tipo: 'livre',
          desenhar: () => (
            <Link href={contador.onde.rota} className={buttonVariants({ variant: 'outline', className: 'h-auto min-h-11 whitespace-normal' })}>
              {contador.nome ? 'Ver o contato' : 'Cadastrar o contador'}
            </Link>
          ),
        },
        {
          id: 'lembrarContadorDias',
          rotulo: 'Lembrar quando ele não responde',
          ajuda: 'O Mister pergunta a você se quer mandar de novo.',
          tipo: 'selecao',
          opcoes: [{ v: '3', rotulo: 'Em 3 dias úteis' }, { v: '5', rotulo: 'Em 5 dias úteis' }, { v: 'nao', rotulo: 'Não lembrar' }],
        },
      ],
    },
    {
      titulo: 'As datas',
      itens: [
        // Passado o dia, o lembrete não tem mais o que lembrar.
        ...(marco.jaVale
          ? []
          : [{
              id: 'lembrarMarco',
              rotulo: `Lembrar do que falta para ${marco.texto}`,
              ajuda: 'Só se faltar alguma coisa.',
              tipo: 'selecao' as const,
              opcoes: [{ v: 'semana', rotulo: 'Toda semana, a partir de janeiro' }, { v: 'mes', rotulo: 'Uma vez por mês' }, { v: 'nao', rotulo: 'Não lembrar' }],
            }]),
        { id: 'contaDentroFora', rotulo: 'Montar a conta "por dentro × por fora"', ajuda: 'Em fevereiro e em agosto, antes de cada janela.', tipo: 'chave' },
      ],
    },
    {
      titulo: 'Quem corrige',
      itens: [
        soParaLer('um', 'Um produto', 'O presidente, com o PIN'),
        soParaLer('varios', 'Vários de uma vez', '"enviar", o número e o PIN', 'Só os que o contador confirmou.'),
        soParaLer('regime', 'Regime, série e certificado', 'Só em Financeiro › Configuração'),
      ],
    },
    {
      titulo: 'As regras que ele usa',
      itens: [
        ...(regras.dados?.regras ?? []).map((r): Ajuste => ({
          id: `regra-${r.chave}`,
          rotulo: r.titulo,
          ajuda: (
            <>
              {r.norma}
              <Fontes fontes={r.fontes} />
            </>
          ),
          palavras: `${r.norma} ${r.fontes.map((f) => f.nome).join(' ')}`,
          tipo: 'livre',
          desenhar: () => <span className="block text-sm font-semibold">Lida em {regras.dados!.lidasEm.split('-').reverse().join('/')}</span>,
        })),
        soParaLer('quem-cuida', 'Quem cuida das regras', 'A DMS', 'A DMS relê as normas. Quando uma muda, a data ao lado dela muda aqui.'),
      ],
      depois: regras.erro ? (
        <p className="flex flex-wrap items-center gap-3 text-sm" role="alert">
          <span className="min-w-0 flex-1 basis-52">Não consegui ler as regras agora. {regras.erro}</span>
          <Button type="button" variant="outline" size="sm" onClick={regras.recarregar} disabled={regras.carregando}>
            {regras.carregando ? 'Tentando…' : 'Tentar de novo'}
          </Button>
        </p>
      ) : !regras.dados ? (
        <p className={`text-sm ${texto2}`} role="status">
          Lendo as regras…
        </p>
      ) : undefined,
    },
  ];

  const mudaram = alterados(grupos, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => {
    aoMudarPendentes(pendentes);
    return () => aoMudarPendentes(0);
  }, [pendentes, aoMudarPendentes]);

  const salvar = async () => {
    if (salvando || !pendentes) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiConferenciaFiscal.salvarAjustes(corpoDosAjustes(valores, mudaram));
      aoSalvo(novos);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos.valores)));
      toast.success('Ajustes salvos.');
      irPara(`${ID}-titulo`, true); // a barra sai com o botão tocado; quem já está em outro ajuste continua nele
    } catch (e) {
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id={ID}
      titulo="Ajustes"
      grupos={grupos}
      valores={valores}
      salvos={salvos}
      aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
      aoSalvar={() => void salvar()}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
        document.getElementById(`${ID}-titulo`)?.focus();
      }}
      salvando={salvando}
      erro={erro}
    />
  );
}
