'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { ajustesNaTela, corpoDosAjustes, opcoesDoAjuste } from '@/lib/ajustes-do-leitor';
import { apiLeitor, type RespostaDosAjustes } from '@/lib/api-leitor';
import { toast } from '@/lib/toast';
import { mensagemDoErro, tamanhoDoArquivo } from '../partes';

// VENCIMENTOS › AJUSTES (protótipo `mockups/regem-leitor-de-documentos.html`, "Ajustes"), só do presidente: a leitura, os avisos, quem
// manda e quem abre, e o que nunca entra. No modelo de Configurações, com a barra do que ainda não foi salvo e a lista do que muda
// antes de gravar.

const ID = 'leitor-ajustes';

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

function gruposDe({ opcoes, limites }: RespostaDosAjustes): GrupoDeAjustes[] {
  return [
    {
      titulo: 'A leitura',
      nota: 'O gasto com a IA fica em Mister › IA e uso.',
      itens: [
        {
          id: 'lerInteiro',
          rotulo: 'Ler os papéis da loja por inteiro',
          ajuda: 'Desligado, o Regem lê só o tipo, o número, quem emitiu e a validade.',
          tipo: 'chave',
        },
        {
          id: 'precoAcima',
          rotulo: 'Mostrar o preço antes de ler',
          ajuda: 'Uma página custa centavos. O arquivo grande espera o seu toque.',
          tipo: 'selecao',
          opcoes: opcoesDoAjuste('precoAcima', opcoes),
        },
        fixo('tamanho', 'Tamanho do arquivo', `Até ${limites.paginas} páginas e ${tamanhoDoArquivo(limites.bytes)}`, 'Com mais páginas que isso, você escolhe quais ler.'),
      ],
    },
    {
      titulo: 'Os avisos',
      itens: [
        {
          id: 'avisoAluguelMeses',
          rotulo: 'Renovação do aluguel',
          ajuda: 'E de novo 30 dias antes de a janela fechar.',
          tipo: 'selecao',
          opcoes: opcoesDoAjuste('avisoAluguelMeses', opcoes),
        },
        { id: 'avisoSeguroDias', rotulo: 'Renovação do seguro', tipo: 'selecao', opcoes: opcoesDoAjuste('avisoSeguroDias', opcoes) },
        {
          id: 'consumoAcima',
          rotulo: 'Consumo fora do normal',
          ajuda: 'Luz, água e gás, por dia, contra o mesmo mês do ano passado. Sem ele, contra a média dos últimos meses, com pelo menos 3.',
          palavras: 'conta',
          tipo: 'selecao',
          opcoes: opcoesDoAjuste('consumoAcima', opcoes),
        },
        fixo('hora', 'Quando cada aviso sai', 'A partir das 9h da loja', 'Quem recebe cada um se escolhe em Mister › Avisos e relatórios.'),
      ],
    },
    {
      titulo: 'Quem manda e quem abre',
      itens: [
        {
          id: 'gerenteManda',
          rotulo: 'O papel que o gerente recebe vai direto ao presidente',
          ajuda: 'Auto de infração, contrato, seguro e convenção. O gerente vê só "mandado".',
          tipo: 'chave',
        },
        fixo('reservados', 'Contrato, seguro, auto e convenção', 'Presidente e C&O'),
      ],
    },
    {
      titulo: 'O que nunca entra',
      itens: [
        fixo('saude', 'Exame, atestado e laudo médico', 'Só a data'),
        fixo('pessoa', 'CPF, documento e endereço de pessoa', 'Não copia', 'Não são copiados do papel para a ficha.'),
        fixo('ordem', 'Ordem escrita no papel', 'Não obedece', 'Vira texto. Nunca muda o que o Regem faz.'),
      ],
    },
  ];
}

export function AjustesDoLeitor({ aoVoltar, aoSalvar }: { aoVoltar: () => void; aoSalvar: () => void }) {
  const leitura = useLeitura<RespostaDosAjustes>(() => apiLeitor.ajustes(), 'ajustes');
  const [gravados, setGravados] = useState<RespostaDosAjustes | null>(null);
  const [pendentes, setPendentes] = useState(0);
  const [saindo, setSaindo] = useState(false);
  const topo = useRef<HTMLDivElement>(null);
  // O botão que abriu esta vista saiu da tela: o teclado e o leitor de tela começam daqui.
  useEffect(() => {
    topo.current?.focus();
  }, []);
  const salvou = (novos: RespostaDosAjustes) => {
    setGravados(novos);
    aoSalvar();
  };

  return (
    <div ref={topo} tabIndex={-1} className="space-y-4 outline-none">
      <Button type="button" variant="outline" size="sm" onClick={() => (pendentes ? setSaindo(true) : aoVoltar())}>
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
        Voltar aos papéis
      </Button>
      <Parte leitura={leitura} oQue="os ajustes da leitura">
        {(lidos) => <Formulario dados={gravados ?? lidos} aoSalvo={salvou} aoMudarPendentes={setPendentes} />}
      </Parte>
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
          <p className="text-sm">{pendentes === 1 ? 'Uma alteração ainda não foi salva e se perde.' : `${pendentes} alterações ainda não foram salvas e se perdem.`}</p>
        </Dialogo>
      )}
    </div>
  );
}

function Formulario({ dados, aoSalvo, aoMudarPendentes }: { dados: RespostaDosAjustes; aoSalvo: (d: RespostaDosAjustes) => void; aoMudarPendentes: (n: number) => void }) {
  const salvos: Valores = ajustesNaTela(dados.ajustes);
  const [valores, setValores] = useState<Valores>(salvos);
  const [conferindo, setConferindo] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const grupos = gruposDe(dados);
  const mudaram = alterados(grupos, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => aoMudarPendentes(pendentes), [pendentes, aoMudarPendentes]);

  const aoTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  const salvar = async () => {
    if (salvando || !pendentes) return;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiLeitor.mudarAjustes(corpoDosAjustes(valores, mudaram));
      aoSalvo(novos);
      setValores(ajustesNaTela(novos.ajustes));
      toast.success('Ajustes salvos.');
      setConferindo(false);
      setTimeout(aoTitulo, 0);
    } catch (e) {
      setErro(mensagemDoErro(e, 'tente de novo.'));
      setConferindo(false);
    } finally {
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
      />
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
        </Dialogo>
      )}
    </>
  );
}
