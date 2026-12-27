'use client';

import { useId, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiManutencao } from '@/lib/api-manutencao';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { comALeitura, corpoDoAparelhoMudado, corpoDoAparelhoNovo, daFicha, faltaNaFicha, FICHA_EM_BRANCO, type CamposDaFicha, type Nomeado, type TelaDoAparelho, type TipoDeAparelho, type TipoNaTela } from '@/lib/manutencao';
import { toast } from '@/lib/toast';
import type { OQueAbre } from './agenda';
import { CampoDaFoto, Carregando, ErroAVista, useEnvio, useFoto, useTela } from './pecas';

// A FICHA DE UM APARELHO, nova ou mudada: a foto da etiqueta preenche o que está em branco, e a pessoa confere antes de guardar. O que ela
// escreveu nunca é trocado pela leitura. A foto nunca impede: sem ela, os campos se escrevem à mão.

type Envio = ReturnType<typeof useEnvio>;

/** Cadastrar. As lojas e os tipos vêm da lista dos aparelhos; `aoCadastrar` abre a ficha do que entrou. */
export function AparelhoNovo({ voltarPara, aoMudar, aoCadastrar, aoFechar }: { voltarPara: string; aoMudar: () => void; aoCadastrar: (o: OQueAbre) => void; aoFechar: () => void }) {
  const id = useId();
  const { l, carregar } = useTela(apiManutencao.aparelhos, 0, 'Não consegui abrir o cadastro agora.');
  const envio = useEnvio({ aoMudar, aoFechar });
  return (
    <Moldura id={id} titulo="Cadastrar pela foto" botao="Cadastrar" pronto={l.tipo === 'ok'} envio={envio} voltarPara={voltarPara} aoFechar={aoFechar}>
      {l.tipo === 'lendo' && <Carregando texto="Abrindo o cadastro…" />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <Campos
          id={id}
          comeco={FICHA_EM_BRANCO}
          lojas={l.v.lojas}
          tipos={l.v.tipos}
          hoje={hojeNaLoja()}
          entraNasMedidas={(lojaId) => l.v.entraNasMedidas.find((x) => x.lojaId === lojaId)?.texto ?? null}
          envio={envio}
          aoGuardar={(c, lojaId, pedePotencia) =>
            void envio.mandar(
              (novo) => apiManutencao.incluirAparelho(corpoDoAparelhoNovo(novo, lojaId, c, pedePotencia)),
              (r) => {
                toast.success(r.texto);
                aoCadastrar({ que: 'aparelho', id: r.id, nome: c.nome.trim() });
              },
            )
          }
        />
      )}
    </Moldura>
  );
}

/** Mudar a ficha. `naFoto`: a pessoa veio para mandar a foto da etiqueta, e o foco já começa nela. */
export function MudarAFicha({ d, naFoto = false, aoMudar, aoFechar }: { d: TelaDoAparelho; naFoto?: boolean; aoMudar: () => void; aoFechar: () => void }) {
  const id = useId();
  const envio = useEnvio({ aoMudar, aoFechar });
  const antes = d.edicao!;
  return (
    <Moldura id={id} titulo="Mudar a ficha" botao="Salvar" pronto envio={envio} aoFechar={aoFechar}>
      <Campos
        id={id}
        comeco={daFicha(antes)}
        lojas={[d.loja]}
        tipos={antes.tipos}
        tipoFixo={antes.tipoFixo}
        hoje={d.hoje}
        naFoto={naFoto}
        // Só avisa quando o tipo muda para um dos que a cozinha mede: o que já é deles não ganha novidade nenhuma.
        entraNasMedidas={(_, tipo) => (antes.tipos.some((t) => t.id === antes.tipo && t.naCozinha) || !tipo.naCozinha ? null : antes.entraNasMedidas)}
        envio={envio}
        aoGuardar={(c, _, pedePotencia) => {
          const corpo = corpoDoAparelhoMudado(d.versao, antes, c, pedePotencia);
          if (!corpo) return aoFechar();
          void envio.mandar(() => apiManutencao.mudarAparelho(d.id, corpo));
        }}
      />
    </Moldura>
  );
}

function Moldura({ id, titulo, botao, pronto, envio, voltarPara, aoFechar, children }: { id: string; titulo: string; botao: string; pronto: boolean; envio: Envio; voltarPara?: string; aoFechar: () => void; children: React.ReactNode }) {
  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={id} className={BOTAO_DO_PE} disabled={!pronto || envio.enviando}>
            {envio.enviando ? 'Um instante…' : botao}
          </Button>
        </>
      }
    >
      {children}
    </Gaveta>
  );
}

function Campos({
  id,
  comeco,
  lojas,
  tipos,
  tipoFixo = null,
  hoje,
  naFoto = false,
  entraNasMedidas,
  envio,
  aoGuardar,
}: {
  id: string;
  comeco: CamposDaFicha;
  lojas: readonly Nomeado[];
  tipos: readonly TipoNaTela[];
  tipoFixo?: string | null;
  hoje: string;
  naFoto?: boolean;
  entraNasMedidas: (lojaId: string, tipo: TipoNaTela) => string | null;
  envio: Envio;
  aoGuardar: (c: CamposDaFicha, lojaId: string, pedePotencia: boolean) => void;
}) {
  const [campoDaLoja, campoDoNome, campoDoTipo, campoDaMarca, campoDaSerie, campoDaCompra, campoDaGarantia, campoDaPotencia] = [useId(), useId(), useId(), useId(), useId(), useId(), useId(), useId()];
  const [lojaId, setLojaId] = useState(lojas.length === 1 ? lojas[0].id : '');
  const [c, setC] = useState(comeco);
  const [lida, setLida] = useState('');
  const mudar = (campos: Partial<CamposDaFicha>) => {
    envio.setErro('');
    setC((antes) => ({ ...antes, ...campos }));
  };
  const foto = useFoto({
    mandar: apiManutencao.lerEtiqueta,
    aoChegar: (r) => {
      setC((antes) => comALeitura(antes, r));
      setLida(r.texto);
    },
    semFoto: 'Escreva os dados aqui embaixo.',
  });
  const tipo = tipos.find((t) => t.id === c.tipo) ?? null;
  const aviso = tipo && lojaId ? entraNasMedidas(lojaId, tipo) : null;
  const guardar = () => {
    if (!lojaId) return envio.setErro('Escolha a loja.');
    if (foto.foto?.indo) return envio.setErro('A foto ainda está sendo lida. Espere um instante, ou toque em "Seguir sem a foto".');
    const falta = faltaNaFicha(c, !!tipo?.pedePotencia);
    if (falta) return envio.setErro(falta);
    aoGuardar(c, lojaId, !!tipo?.pedePotencia);
  };
  return (
    <form
      id={id}
      className="space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!envio.enviando) guardar();
      }}
    >
      {lojas.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor={campoDaLoja}>Loja</Label>
          <Select
            id={campoDaLoja}
            value={lojaId}
            onChange={(e) => {
              envio.setErro('');
              setLojaId(e.target.value);
            }}
          >
            <option value="">Escolha a loja</option>
            {lojas.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </Select>
        </div>
      )}
      <CampoDaFoto
        f={foto}
        rotulo={comeco.etiquetaRef ? 'Trocar a foto da etiqueta' : 'Foto da etiqueta'}
        indo="Lendo a etiqueta…"
        dito={lida}
        dica='Eu leio, e você confere. A etiqueta quase nunca traz a data da compra: sem ela, a garantia fica "sem data".'
        focoInicial={naFoto}
        aoTirar={() => {
          setLida('');
          setC((antes) => ({ ...antes, etiquetaRef: comeco.etiquetaRef }));
        }}
      />
      <div className="space-y-1.5">
        <Label htmlFor={campoDoNome}>Nome</Label>
        <Input id={campoDoNome} autoComplete="off" maxLength={60} value={c.nome} placeholder="Exemplo: geladeira dos molhos" onChange={(e) => mudar({ nome: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoTipo}>Tipo</Label>
        <Select id={campoDoTipo} value={c.tipo} disabled={!!tipoFixo} onChange={(e) => mudar({ tipo: e.target.value as TipoDeAparelho | '' })}>
          {!c.tipo && <option value="">Escolha o tipo</option>}
          {tipos.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
        </Select>
        {tipoFixo && <p className={`break-words ${texto2}`}>{tipoFixo}</p>}
      </div>
      {aviso && (
        <Faixa tom="info" aoVivo>
          {aviso}
        </Faixa>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={campoDaMarca}>Marca e modelo</Label>
        <Input id={campoDaMarca} autoComplete="off" maxLength={80} value={c.marcaModelo} onChange={(e) => mudar({ marcaModelo: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaSerie}>Número de série (opcional)</Label>
        <Input id={campoDaSerie} autoComplete="off" maxLength={60} className="font-mono" value={c.serie} onChange={(e) => mudar({ serie: e.target.value })} />
      </div>
      {tipo?.pedePotencia && (
        <div className="space-y-1.5">
          <Label htmlFor={campoDaPotencia}>Potência, em BTU/h</Label>
          <Input id={campoDaPotencia} inputMode="numeric" autoComplete="off" maxLength={7} className="max-w-52 font-mono" value={c.btu} placeholder="12.000" onChange={(e) => mudar({ btu: e.target.value })} />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={campoDaCompra}>Data da compra</Label>
        <Input id={campoDaCompra} type="date" max={hoje} className="max-w-52" value={c.compradoEm} onChange={(e) => mudar({ compradoEm: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaGarantia}>Garantia, em meses</Label>
        <Input id={campoDaGarantia} inputMode="numeric" autoComplete="off" maxLength={3} className="w-28 font-mono" value={c.garantiaMeses} onChange={(e) => mudar({ garantiaMeses: e.target.value })} />
        <p className={`break-words ${texto2}`}>Está na nota ou no manual. Sem garantia, escreva 0. Se você ainda não sabe, deixe em branco.</p>
      </div>
      <ErroAVista erro={envio.erro} />
    </form>
  );
}
