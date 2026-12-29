import { randomUUID } from 'node:crypto';
import { HttpException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { AuthUser } from '../../../auth/auth-user';
import { palavras } from '../../dados-da-loja/ditado-na-conversa';
import { ManutencaoLeituraService } from '../../manutencao/manutencao-leitura.service';
import { type DeQueOrcamentoDto, lerPelaPorta, OrcamentoNovoDto } from '../dto/manutencao-nuvem.dto';
import { OrcamentosEnvioService } from '../orcamentos/orcamentos-envio.service';
import { OrcamentosService } from '../orcamentos/orcamentos.service';
import { aFraseDaRecusa, type LinkDaTela, naTela } from './manutencao-pelo-mister.service';
import { acharPeloNome, asManutencoes, type Erro, limpo, ONDE_FICA, orcamentoNaConversa, osAparelhos, type TextoInteiro } from './na-conversa';
import {
  ateQuando,
  deQueOrcar,
  deQuemSao,
  desfechoDeMandar,
  type Destes,
  type EmpresaDita,
  escolherEmpresas,
  type OrcamentoDito,
  type OrcamentoMostrado,
  oQueDizerJunto,
  porQueNaoEstes,
  porQueNaoPedir,
  porQueNaoVai,
  textoParaCopiar,
} from './orcamento-na-conversa';

export type OrcamentoPreparado =
  /** A mensagem numerada, para a pessoa conferir e mandar. `nota`: o que a IA precisa dizer junto. */
  | { que: 'mostrar'; mostrado: OrcamentoMostrado; nota: string | null }
  /** O envio pelo Regem está desligado: o texto, e nada guardado. */
  | { que: 'copiar'; dados: Record<string, unknown>; texto: TextoInteiro; links: LinkDaTela[] }
  | { que: 'erro'; dados: Record<string, unknown>; links: LinkDaTela[] };

const erro = (porque: string, links: LinkDaTela[] = [], mais: Record<string, unknown> = {}): OrcamentoPreparado => ({ que: 'erro', dados: { erro: porque, ...mais }, links });

/**
 * O PEDIDO DE ORÇAMENTO PELA CONVERSA COM O MISTER (M4; MT-6). Prepara pela porta da tela, com a pessoa que está falando: o orçamento nasce quando ela
 * pede para ver, como o "Conferir a mensagem" da tela, e nada sai daqui sem a proposta que ela confirmou digitando "enviar" e o número. O Regem não
 * contrata, não escolhe a empresa e não manda a quem não está no cadastro.
 */
@Injectable()
export class OrcamentoPeloMisterService {
  constructor(
    private readonly orcamentos: OrcamentosService,
    private readonly envio: OrcamentosEnvioService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // ───────────────────────────────────────────── preparar ─────────────────────────────

  async preparar(u: AuthUser, unidade: string | null, d: OrcamentoDito, agora = Date.now()): Promise<OrcamentoPreparado> {
    try {
      return d.numeros.length ? await this.peloNumero(u, unidade, d.numeros, agora) : await this.peloNome(u, unidade, d, agora);
    } catch (e) {
      if (e instanceof HttpException) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }

  private async peloNumero(u: AuthUser, unidade: string | null, numeros: readonly number[], agora: number): Promise<OrcamentoPreparado> {
    const destes = await this.deQuemSao(u, unidade, numeros, agora);
    return destes.que === 'deste' ? this.mostrar(u, destes, agora) : erro(porQueNaoEstes(destes));
  }

  private async peloNome(u: AuthUser, unidade: string | null, d: OrcamentoDito, agora: number): Promise<OrcamentoPreparado> {
    const de = await this.deQue(u, unidade, d, agora);
    if ('erro' in de) return erro(de.erro);
    const novo = await this.orcamentos.novo(u, unidade, de, agora);
    const links = [novo.de.que === 'servico' ? naTela('agenda', novo.de.id, 'A manutenção') : naTela('aparelhos', novo.de.id, 'A ficha do aparelho')];
    const porque = porQueNaoPedir(novo);
    if (porque) return erro(porque, links);
    // O aberto não muda: quem entra depois orça a mesma coisa.
    const { aberto: aberta } = novo;
    const quando = ateQuando(aberta ? '' : d.ate, novo.ate, novo.hoje);
    if ('erro' in quando) return erro(quando.erro);
    const pede = { oQue: (!aberta && d.oQue) || novo.oQue, ate: quando.ate };
    if (!novo.compras.ligada) {
      const texto = await this.orcamentos.textoPara(u, novo.lojaId, de, pede, agora);
      const dados = limpo({
        mandei: `O texto do pedido de orçamento (${novo.de.nome}) vai inteiro numa mensagem só dele, logo depois da sua resposta. Não repita nem resuma o texto.`,
        porQueNaoMando: novo.compras.porque,
        quemJaFez: novo.empresas.map((e) => e.nome),
        depois: `Quando a empresa responder, a pessoa anota o preço e o dia em ${ONDE_FICA}, e o Regem mostra os orçamentos lado a lado.`,
      });
      return { que: 'copiar', dados, texto: textoParaCopiar(novo.de.nome, texto), links };
    }

    const aberto = aberta && (await this.orcamentos.ver(u, novo.lojaId, aberta.id, agora));
    const ditas: EmpresaDita[] = [];
    for (const nome of d.empresas) ditas.push({ nome, achadas: await this.noCadastro(u, nome) });
    const aQuem = escolherEmpresas({ novo, aberto, ditas });
    if ('erro' in aQuem) return erro(aQuem.erro, links, aberto ? { orcamento: orcamentoNaConversa(aberto) } : {});
    const novas = aQuem.novas.map((fornecedorId) => ({ id: randomUUID(), fornecedorId }));
    const orcamentoId = novas.length
      ? (await this.orcamentos.pedir(u, novo.lojaId, lerPelaPorta(OrcamentoNovoDto, { ...de, ...pede, id: randomUUID(), empresas: novas }), agora)).id
      : aberto!.id;
    const nota = oQueDizerJunto({ novas: novas.length, ditas: ditas.length, temAberto: !!aberto, quantas: novo.quantas });
    return this.mostrar(u, { orcamentoId, lojaId: novo.lojaId, empresas: [...aQuem.daqui, ...novas.map((e) => e.id)] }, agora, nota);
  }

  private async deQue(u: AuthUser, unidade: string | null, d: OrcamentoDito, agora: number): Promise<DeQueOrcamentoDto | Erro> {
    // A agenda é da M1, que sobe também na loja e não sabe desta parte: o serviço dela se acha na hora.
    const m1 = this.moduleRef.get(ManutencaoLeituraService, { strict: false });
    const servicos = d.tipo === 'conserto_de_aparelho' ? [] : asManutencoes(await m1.agenda(u, unidade, agora));
    const aparelhos = d.tipo === 'manutencao_da_agenda' ? [] : osAparelhos(await m1.aparelhos(u, unidade, agora));
    return deQueOrcar(d, servicos, aparelhos);
  }

  /** Quem está no cadastro com este nome. A busca da tela não ignora acento: se o nome inteiro não achar, vale a lista curta e, depois, cada palavra. */
  private async noCadastro(u: AuthUser, nome: string): Promise<EmpresaDita['achadas']> {
    const cadaPalavra = palavras(nome).filter((p) => p.length > 2).sort((a, b) => b.length - a.length);
    for (const busca of [nome, '', ...cadaPalavra.slice(0, 3)]) {
      const achadas = acharPeloNome((await this.orcamentos.empresas(u, { busca })).empresas, nome, (e) => [e.nome]);
      if (achadas.length) return achadas;
    }
    return [];
  }

  // ───────────────────────────────────────────── "enviar 9" ────────────────────────────

  async deQuemSao(u: AuthUser, unidade: string | null, numeros: readonly number[], agora = Date.now()): Promise<Destes> {
    return deQuemSao(numeros, await this.envio.pelosNumeros(u, unidade, numeros, agora));
  }

  /** A mensagem como está agora, ou por que ela não vai. Nada sai. */
  async mostrar(u: AuthUser, o: { orcamentoId: string; lojaId: string; empresas: readonly string[] }, agora = Date.now(), nota: string | null = null): Promise<OrcamentoPreparado> {
    try {
      const { de } = await this.orcamentos.ver(u, o.lojaId, o.orcamentoId, agora);
      const previa = await this.envio.previa(u, o.lojaId, o.orcamentoId, o.empresas, agora);
      const porque = porQueNaoVai(previa);
      if (porque) return erro(porque, [de.que === 'servico' ? naTela('agenda', de.id, 'A manutenção') : naTela('aparelhos', de.id, 'A ficha do aparelho')]);
      return { que: 'mostrar', mostrado: { orcamentoId: o.orcamentoId, lojaId: o.lojaId, nome: de.nome, previa }, nota };
    } catch (e) {
      if (e instanceof HttpException) return erro(aFraseDaRecusa(e));
      throw e;
    }
  }

  /** Esta pessoa ainda não criou o PIN de aprovação. */
  async semPin(u: AuthUser): Promise<boolean> {
    return (await this.envio.pagina(u)).tipo === 'criar';
  }

  /** Só com a proposta confirmada por esta pessoa. A recusa da porta sobe como veio. */
  async mandar(u: AuthUser, propostaId: string, agora = Date.now()): Promise<{ feita: boolean; texto: string }> {
    const { envios, avisos, porEmail } = await this.envio.mandarPelaProposta(u, propostaId, agora);
    return desfechoDeMandar(envios, avisos, porEmail);
  }
}
