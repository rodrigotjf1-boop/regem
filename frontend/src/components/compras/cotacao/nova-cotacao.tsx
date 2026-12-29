'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, getCategoria, handleApiError, podePerm } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { noCampo } from '@/lib/compras-prontas';
import { abertaDaRecusa, escolhidosDeInicio, novaCotacao, type CotacaoNaTela, type ErrosDaNova, type ParaCotar } from '@/lib/cotacoes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { FornecedorNovo } from './fornecedor-novo';

// "PEDIR COTAÇÃO DE MUÇARELA?" (protótipo `mockups/regem-compras-e-fornecedores.html`, CF-10): quanto a loja precisa e a quem perguntar,
// até o limite de Configurações › Compras. O texto é um só para todos. Aqui ele só é escrito: quem manda é a pessoa, na cotação que se
// abre em seguida, com "enviar" e o número.

/** A cotação a abrir: a que nasceu agora vem inteira; da que já existia, só se sabe qual é. Quem chega pelo endereço não sabe o título. */
export type CotacaoAAbrir = { id: string; titulo?: string; lida?: CotacaoNaTela };
type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; p: ParaCotar };
type Pessoa = { id: string; nome: string; relacao: string };
const CADASTRAR = '*novo';
/** O que mudou desde que o diálogo abriu: ele lê de novo, e a pessoa confere. */
const LER_DE_NOVO = ['CHAVE_DE_OUTRA', 'MEDIDA_MUDOU', 'FORNECEDOR_FORA', 'FORNECEDORES_DEMAIS'];

export function NovaCotacao({ itemId, nome, voltarPara, aoFechar, aoAbrir, aoCriarSozinha }: {
  itemId: string;
  nome: string;
  voltarPara: string;
  aoFechar: () => void;
  aoAbrir: (c: CotacaoAAbrir) => void;
  /** Nasceu depois de a pessoa fechar o diálogo: nada se abre, e a lista relê. */
  aoCriarSozinha: () => void;
}) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [quantidade, setQuantidade] = useState('');
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  /** Quem a pessoa acrescentou: não estava entre os que já vendem o produto. */
  const [deFora, setDeFora] = useState<Pessoa[]>([]);
  const [cadastrando, setCadastrando] = useState(false);
  const [erros, setErros] = useState<ErrosDaNova>({});
  const [recado, setRecado] = useState('');
  const [escrevendo, setEscrevendo] = useState(false);
  // O mesmo toque repetido (rede que caiu) leva a mesma chave: não nasce uma segunda cotação.
  const chave = useRef('');
  const vivo = useRef(true);
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();
  const p = estado.tipo === 'pronto' ? estado.p : null;

  const carregar = useCallback(() => {
    chave.current = uuid();
    setEstado({ tipo: 'carregando' });
    void ler(
      () => apiCompras.prepararCotacao(itemId),
      (r) => {
        setEstado({ tipo: 'pronto', p: r });
        setQuantidade((q) => q || (r.quantidade === null ? '' : noCampo(r.quantidade)));
        setEscolhidos(escolhidosDeInicio(r));
        setDeFora([]);
        setErros({});
      },
      (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui preparar a cotação agora.') }),
    );
  }, [itemId, ler]);
  useEffect(() => {
    vivo.current = true;
    carregar();
    return () => {
      vivo.current = false;
      ler.invalidar();
    };
  }, [carregar, ler]);

  const podeCadastrar = ['presidente', 'gerente', 'suporte'].includes(getCategoria() ?? '') && podePerm('cadastros');
  const cheio = !!p && escolhidos.length >= p.ate;
  const limite = p ? `Já são ${p.ate}. Para trocar, desmarque um.` : '';
  const pessoas: Pessoa[] = [...(p?.fornecedores ?? []), ...deFora];
  const outros = (p?.outros ?? []).filter((o) => !deFora.some((f) => f.id === o.id));

  function marcar(f: string, vai: boolean) {
    setErros((e) => ({ ...e, fornecedores: vai && cheio ? limite : undefined }));
    if (!vai || !cheio) setEscolhidos((l) => (vai ? [...l.filter((x) => x !== f), f] : l.filter((x) => x !== f)));
  }
  function acrescentar(f: { id: string; nome: string }, relacao: string) {
    setDeFora((l) => [...l.filter((x) => x.id !== f.id), { ...f, relacao }]);
    marcar(f.id, true);
    setCadastrando(false);
    irPara(id(`f-${f.id}`));
  }

  async function escrever() {
    if (!p || escrevendo) return;
    const r = novaCotacao(p, quantidade, escolhidos, chave.current);
    const faltam: ErrosDaNova = 'erros' in r ? r.erros : {};
    if (cadastrando) faltam.fornecedores = 'Termine de cadastrar o fornecedor novo, ou toque em "Cancelar" nele.';
    setErros(faltam);
    if (faltam.quantidade || faltam.fornecedores || 'erros' in r) {
      irPara(id(faltam.quantidade ? 'quantidade' : 'fornecedores'));
      return;
    }
    setRecado('');
    setEscrevendo(true);
    try {
      const c = await apiCompras.criarCotacao(r.nova);
      if (vivo.current) aoAbrir({ id: c.id, titulo: c.titulo, lida: c });
      else aoCriarSozinha();
    } catch (e) {
      setEscrevendo(false);
      const [codigo, aberta] = e instanceof ApiError ? [e.code ?? '', abertaDaRecusa(e.details)] : ['', null];
      if (aberta) {
        setEstado({ tipo: 'pronto', p: { ...p, aberta } });
        irPara(id('aberta'));
        return;
      }
      setRecado(handleApiError(e, 'Não consegui escrever o texto agora.'));
      irPara(id('recado'));
      if (!LER_DE_NOVO.includes(codigo)) return;
      // A quantidade era na medida de antes.
      if (codigo === 'MEDIDA_MUDOU') setQuantidade('');
      carregar();
    }
  }

  const aberta = p?.aberta ?? null;
  return (
    <Dialogo titulo={`Pedir cotação de ${p?.produto.nome ?? nome}?`} aoFechar={aoFechar} fecharNoFundo={false} voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={aoFechar}>Voltar</Button>
          {p && aberta && <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAbrir({ id: aberta, titulo: p.produto.nome })}>Abrir a cotação</Button>}
          {p && !aberta && <Button type="button" className={BOTAO_DO_PE} disabled={escrevendo} onClick={() => void escrever()}>{escrevendo ? 'Escrevendo…' : 'Escrever o texto'}</Button>}
        </>
      }>
      <div className="space-y-4 text-sm" data-cotar={estado.tipo === 'pronto' ? (aberta ? 'aberta' : 'nova') : estado.tipo}>
        {recado && <Faixa id={id('recado')} tom="critico" alerta titulo={recado} texto="Nada foi mandado." />}
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Preparando a cotação…</p>
            <SkeletonList rows={3} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <Faixa tom="critico" alerta titulo={estado.msg}>
            <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={carregar}>Tentar de novo</Button>
          </Faixa>
        )}
        {p && aberta && <Faixa id={id('aberta')} tom="info" titulo={`Já há uma cotação aberta de ${p.produto.nome}.`} texto="Cada produto tem uma cotação de cada vez. Abra a que já existe para mandar, anotar os preços ou encerrar." />}
        {p && !aberta && (
          <>
            <p className="break-words">Vai um texto igual para cada um. Nada sai agora: você confere antes de mandar.</p>
            <div className="space-y-1.5">
              <Label htmlFor={id('quantidade')}>Quanto você precisa</Label>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Input id={id('quantidade')} value={quantidade} inputMode={p.inteira ? 'numeric' : 'decimal'} autoComplete="off" maxLength={12} className="w-28 flex-none font-mono"
                  aria-invalid={erros.quantidade ? 'true' : undefined} aria-describedby={`${id('medida')} ${id('porque')}${erros.quantidade ? ` ${id('quantidade-erro')}` : ''}`}
                  onChange={(e) => {
                    setQuantidade(e.target.value);
                    setErros((x) => ({ ...x, quantidade: undefined }));
                  }} />
                <span id={id('medida')} className="min-w-0 break-words">{p.embalagem}</span>
              </span>
              {erros.quantidade && <Erro id={id('quantidade-erro')} texto={erros.quantidade} />}
              <span id={id('porque')} className={`block break-words text-xs ${texto2}`}>{[p.porque, p.acaba && `Acaba em ${p.acaba}.`].filter(Boolean).join(' ')}</span>
            </div>
            <div id={id('fornecedores')} tabIndex={-1} role="group" aria-labelledby={id('quem')} aria-describedby={erros.fornecedores ? id('fornecedores-erro') : undefined} className="space-y-2 outline-none">
              <b id={id('quem')} className="block">A quem perguntar, até {p.ate}</b>
              {p.fornecedores.length < 2 && !deFora.length && (
                <p className="break-words">
                  {p.fornecedores.length ? 'Nenhum outro fornecedor' : 'Nenhum fornecedor'} de {p.produto.nome} no cadastro. Indique um, e o texto sai pronto.
                </p>
              )}
              {pessoas.map((f) => (
                <Marca key={f.id} id={id(`f-${f.id}`)} marcada={escolhidos.includes(f.id)} aoMudar={(v) => marcar(f.id, v)}>
                  {f.nome}
                  <span className={`block text-xs font-normal ${texto2}`}>{f.relacao}</span>
                </Marca>
              ))}
              {erros.fornecedores && <Erro id={id('fornecedores-erro')} texto={erros.fornecedores} />}
              {cadastrando && (
                <FornecedorNovo aoCadastrar={(f) => acrescentar(f, 'Acabou de entrar no cadastro')}
                  aoCancelar={() => {
                    setCadastrando(false);
                    setErros((e) => ({ ...e, fornecedores: undefined }));
                    irPara(id('outro'));
                  }} />
              )}
              {!cadastrando && cheio && !erros.fornecedores && <p className={`break-words text-xs ${texto2}`}>{limite}</p>}
              {!cadastrando && !cheio && (outros.length > 0 || podeCadastrar) && (
                <div className="space-y-1.5">
                  <Label htmlFor={id('outro')}>Outro fornecedor</Label>
                  <Select id={id('outro')} value=""
                    onChange={(e) => {
                      const f = outros.find((o) => o.id === e.target.value);
                      if (e.target.value === CADASTRAR) setCadastrando(true);
                      else if (f) acrescentar(f, 'Você escolheu agora');
                    }}>
                    <option value="">Escolha para acrescentar</option>
                    {outros.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
                    {podeCadastrar && <option value={CADASTRAR}>＋ cadastrar novo</option>}
                  </Select>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Dialogo>
  );
}

const Erro = ({ id, texto }: { id: string; texto: string }) => (
  <span id={id} role="alert" className="block break-words text-sm font-semibold text-destructive">{texto}</span>
);
