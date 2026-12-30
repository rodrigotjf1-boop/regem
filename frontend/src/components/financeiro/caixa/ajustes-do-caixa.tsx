'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import { corpoDosAjustes, emCentavos, MAIOR_MINIMO, valoresDosAjustes, type AjustesDoCaixa } from '@/lib/caixa-90-dias';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { emReais } from '@/lib/contas-a-pagar';
import { toast } from '@/lib/toast';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '../contas/leitura';

// FINANCEIRO › CONTAS A PAGAR › AJUSTES DO CAIXA (protótipo `mockups/regem-caixa-e-contratos.html`, aba "Ajustes", os grupos "O caixa" e "O
// dinheiro"), só do presidente, no modelo de Configurações. Ligar e desligar o aviso, e dizer para quem ele vai, continua no Mister.

const ID = 'caixa-ajustes';
const opcoes = (L: readonly number[], rotulo: (n: number) => string) => L.map((n) => ({ v: String(n), rotulo: rotulo(n) }));

function gruposDosAjustes(a: AjustesDoCaixa): GrupoDeAjustes[] {
  return [
    {
      titulo: 'O caixa',
      nota: 'O aviso chega pelo Mister, só ao presidente. Liga e desliga em Mister › Avisos e relatórios.',
      itens: [
        { id: 'dias', rotulo: 'Quantos dias olhar', tipo: 'selecao', opcoes: opcoes(a.opcoes.dias, (n) => `${n} dias`) },
        { id: 'avisarAntes', rotulo: 'Avisar antes do aperto', tipo: 'selecao', opcoes: opcoes(a.opcoes.avisarAntes, (n) => `${n} dias antes`), palavras: 'mister' },
        {
          id: 'minimoCentavos', rotulo: 'O mínimo na conta', tipo: 'livre', ajuda: 'Abaixo disso, a semana aparece como "Aperta".',
          desenhar: (valor, mudar) => <InputMoeda value={String(valor)} onChange={mudar} ariaLabel="O mínimo na conta" />,
        },
        { id: 'soSeFaltarCentavos', rotulo: 'Só avisar se faltar', tipo: 'selecao', opcoes: opcoes(a.opcoes.soSeFaltarCentavos, emReais), palavras: 'mister' },
        { id: 'costume', rotulo: 'Contar as compras de costume', tipo: 'chave', ajuda: 'Pela média das últimas 8 semanas. Desligado, entram só as contas lançadas e os pedidos.' },
        { id: 'perguntarRetirada', rotulo: 'Perguntar o que é cada retirada', tipo: 'chave', ajuda: 'Desligado, o quadro "Retiradas dos sócios" não aparece.' },
      ],
    },
    {
      titulo: 'O dinheiro',
      itens: [
        { id: 'avisarJuro', rotulo: 'Avisar o juro do limite', tipo: 'chave', ajuda: 'Quando ele aparecer no extrato.', palavras: 'cheque especial mister' },
        {
          id: 'lembrarRegistrato', rotulo: 'Lembrar do Registrato', tipo: 'chave', ajuda: 'A cada 3 meses.', palavras: 'banco central mister',
          ...(a.registratoNoGoverno ? { travado: 'Quem lembra é Vencimentos › Caixas do governo.' } : {}),
        },
        {
          id: 'soVoce', rotulo: 'Pegar empréstimo, antecipar ou dar garantia', tipo: 'livre', palavras: 'crédito banco',
          desenhar: () => <Selo quebrar>🔒 Só você, no banco</Selo>,
        },
      ],
    },
  ];
}

export function AjustesDoCaixaNaTela({ aoVoltar, aoSalvar }: { aoVoltar: () => void; /** O caixa se refaz com os ajustes novos. */ aoSalvar: () => void }) {
  const { l, carregar, trocar } = useLeitura<AjustesDoCaixa>(apiCaixa.ajustes, 0, 'Não consegui ler os ajustes agora.');
  /** Só o que a pessoa mudou e não salvou, por cima do que está gravado. */
  const [mexidos, setMexidos] = useState<Valores>({});
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [saindo, setSaindo] = useState(false);
  const lida = l.tipo === 'ok';
  // A tela trocou de lugar: quem usa teclado ou leitor de tela começa pelo título dela.
  useEffect(() => {
    if (lida) document.getElementById(`${ID}-titulo`)?.focus();
  }, [lida]);

  const voltar = (pendentes: number) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => (pendentes ? setSaindo(true) : aoVoltar())}>
        <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Voltar ao caixa
      </Button>
      <span className={`min-w-0 break-words text-sm ${texto2}`}>Financeiro › Contas a pagar › Ajustes do caixa</span>
    </div>
  );
  if (l.tipo !== 'ok')
    return (
      <div className="space-y-4">
        {voltar(0)}
        {l.tipo === 'lendo' ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Carregando os ajustes…
            </p>
            <SkeletonList rows={5} />
          </div>
        ) : (
          <Falhou msg={l.msg} tentar={carregar} />
        )}
      </div>
    );

  const a = l.v;
  const salvos = valoresDosAjustes(a);
  const valores: Valores = { ...salvos, ...mexidos };
  const grupos = gruposDosAjustes(a);
  const mudaram = alterados(grupos, valores, salvos);
  const demais = (emCentavos(String(valores.minimoCentavos)) ?? 0) > MAIOR_MINIMO;

  async function salvar() {
    if (salvando || !mudaram.length || demais) return;
    const enviados = mexidos;
    setSalvando(true);
    setErro('');
    try {
      const corpo = corpoDosAjustes(a.versao, valores, mudaram);
      const { versao } = await apiCaixa.mudarAjustes(corpo);
      trocar({ ...a, ...corpo, versao } as AjustesDoCaixa);
      // Já estava assim, ou outra pessoa mudou outro ajuste antes: os que esta não mandou podem ser outros.
      if (versao !== a.versao + 1) carregar();
      // O campo que a pessoa mudou enquanto a resposta vinha continua com o valor dela, por salvar.
      setMexidos((agora) => valoresDepoisDeSalvar(enviados, agora, {} as Record<string, Valor>));
      toast.success('Ajustes salvos.');
      aoSalvar();
    } catch (e) {
      setErro(handleApiError(e, 'não consegui falar com o Regem. Confira a internet e tente de novo.'));
      // Outra pessoa mudou antes: a tela mostra como está, e o que esta pessoa mudou continua nela.
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM') carregar();
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="space-y-4">
      {voltar(mudaram.length)}
      <Ajustes
        id={ID}
        titulo="Ajustes do caixa"
        grupos={grupos}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setMexidos((antes) => ({ ...antes, [chave]: valor }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setMexidos({});
          setErro('');
        }}
        salvando={salvando}
        erro={erro}
        erros={demais ? { minimoCentavos: `Até ${emReais(MAIOR_MINIMO)}.` } : undefined}
        antes={l.velha ? <Falhou msg={l.velha} tentar={carregar} /> : undefined}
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
          <p className="text-sm">O que você mudou nos ajustes do caixa ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </div>
  );
}
