import express from "express";
import axios from "axios";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const MKAUTH_BASE_URL = process.env.MKAUTH_BASE_URL;
const MKAUTH_CLIENT_ID = process.env.MKAUTH_CLIENT_ID;
const MKAUTH_CLIENT_SECRET = process.env.MKAUTH_CLIENT_SECRET;

// estado de sessão em memória
const sessionState = {}; // { from: "aguardando_cpf" | undefined }

// normaliza o número do WhatsApp
function normalizeFrom(valor) {
  return String(valor || "").replace(/[^0-9]/g, "");
}

// limpar CPF/CNPJ
function limparCpfCnpj(text) {
  return String(text || "").replace(/[^0-9]/g, "");
}

// aceita CPF (11) ou CNPJ (14)
function pareceCpfCnpj(num) {
  return /^[0-9]{11}$/.test(num) || /^[0-9]{14}$/.test(num);
}

// extrai titulos do JSON {Total, titulos} ou similares
function extrairTitulos(resData) {
  if (!resData || typeof resData !== "object") return [];

  if (Array.isArray(resData.titulos)) {
    return resData.titulos;
  }

  if (Array.isArray(resData)) {
    return resData;
  }

  return [];
}

// gera JWT NOVO na hora usando Basic Auth (sem cache)
async function gerarJwtNovo() {
  if (!MKAUTH_BASE_URL || !MKAUTH_CLIENT_ID || !MKAUTH_CLIENT_SECRET) {
    throw new Error("Variáveis de ambiente da API MK-AUTH não configuradas");
  }

  // Basic: Client_Id:Client_Secret
  const basicRaw = `${MKAUTH_CLIENT_ID}:${MKAUTH_CLIENT_SECRET}`;
  const basicAuth = "Basic " + Buffer.from(basicRaw).toString("base64");

  const resp = await axios.get(MKAUTH_BASE_URL + "/", {
    headers: {
      Authorization: basicAuth
    },
    timeout: 8000
  });

  // pela documentação, o JWT vem no cabeçalho ou no corpo; aqui lemos o corpo
  const jwtBody = typeof resp.data === "string" ? resp.data.trim() : "";

  if (!jwtBody) {
    throw new Error("JWT vazio ao gerar token na raiz da API");
  }

  return jwtBody;
}

// webhook Evolution
app.post("/webhook/evolution", async (req, res) => {
  try {
    const body = req.body;

    const rawText = body?.data?.message?.text || "";
    const rawFrom = body?.data?.from || "";

    if (!rawText || !rawFrom) {
      return res.status(400).json({ error: "Payload inválido" });
    }

    const from = normalizeFrom(rawFrom);
    const text = rawText.trim();

    const msgBase = text
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");

    // 1) se a mensagem contém "boleto": inicia fluxo e pede CPF/CNPJ
    if (msgBase.includes("boleto")) {
      sessionState[from] = "aguardando_cpf";

      return res.json({
        reply: {
          message:
            "Para localizar seus boletos, digite agora seu CPF ou CNPJ apenas com números.\n\nExemplo:\nCPF: 12345678901\nCNPJ: 12345678000199",
          actions: []
        }
      });
    }

    // 2) se estamos aguardando CPF/CNPJ para esse remetente
    if (sessionState[from] === "aguardando_cpf") {
      const cpfCnpj = limparCpfCnpj(text);

      if (!pareceCpfCnpj(cpfCnpj)) {
        return res.json({
          reply: {
            message:
              "Não reconheci esse CPF/CNPJ.\nEnvie apenas números, por favor. Exemplo: 12345678901",
            actions: []
          }
        });
      }

      // consome o estado
      delete sessionState[from];

      // gera JWT novo AGORA
      let jwt;
      try {
        jwt = await gerarJwtNovo();
        console.log("JWT GERADO NA HORA (tamanho):", jwt.length);
      } catch (e) {
        console.error("Erro ao gerar JWT na hora:", e.message);
        return res.json({
          reply: {
            message:
              "Não consegui gerar o token de acesso aos boletos. Tente novamente em alguns minutos.",
            actions: []
          }
        });
      }

      console.log("===== CONSULTA TITULOS PARA CPF/CNPJ:", cpfCnpj, "=====");

      // busca ABERTOS
      let abertos = [];
      try {
        const urlAberto = `${MKAUTH_BASE_URL}/titulo/aberto/${encodeURIComponent(cpfCnpj)}`;
        console.log("GET ABERTO:", urlAberto);

        const respAberto = await axios.get(urlAberto, {
          headers: { Authorization: `Bearer ${jwt}` },
          timeout: 8000
        });

        console.log("==== RESPOSTA TITULO ABERTO ====");
        console.log(JSON.stringify(respAberto.data, null, 2));

        abertos = extrairTitulos(respAberto.data);
        console.log("ABERTOS EXTRAIDOS:", abertos.length);
      } catch (e) {
        console.error("Erro ao buscar titulos abertos:", e.message);
      }

      // busca VENCIDOS
      let vencidos = [];
      try {
        const urlVencido = `${MKAUTH_BASE_URL}/titulo/vencido/${encodeURIComponent(cpfCnpj)}`;
        console.log("GET VENCIDO:", urlVencido);

        const respVencido = await axios.get(urlVencido, {
          headers: { Authorization: `Bearer ${jwt}` },
          timeout: 8000
        });

        console.log("==== RESPOSTA TITULO VENCIDO ====");
        console.log(JSON.stringify(respVencido.data, null, 2));

        vencidos = extrairTitulos(respVencido.data);
        console.log("VENCIDOS EXTRAIDOS:", vencidos.length);
      } catch (e) {
        console.error("Erro ao buscar titulos vencidos:", e.message);
      }

      const totalAbertos = abertos.length;
      const totalVencidos = vencidos.length;
      const totalGeral = totalAbertos + totalVencidos;

      console.log("RESUMO CONTAGEM => Abertos:", totalAbertos, "Vencidos:", totalVencidos);

      if (totalGeral === 0) {
        return res.json({
          reply: {
            message:
              "Não encontrei boletos em aberto ou vencidos para esse CPF/CNPJ.\nSe achar que é um erro, confirme os números e tente novamente com *boleto*.",
            actions: []
          }
        });
      }

      // escolhe um título para destaque (prioriza aberto)
      const destaque =
        totalAbertos > 0 ? abertos[0] : vencidos[0];

      const valor = Number(destaque.valor || 0).toFixed(2);
      const venc = destaque.datavenc || "sem data";
      const linha =
        destaque.linhadig || destaque.linha_digitavel || "";
      const pixLink =
        destaque.pix || destaque.pix_link || "";

      let textoResposta =
        `Encontrei ${totalGeral} título(s) para esse CPF/CNPJ.\n` +
        `Em aberto: ${totalAbertos}\n` +
        `Vencidos: ${totalVencidos}\n\n` +
        `Título em destaque:\n` +
        `Status: ${destaque.status || "indefinido"}\n` +
        `Valor: R$ ${valor}\n` +
        `Vencimento: ${venc}\n`;

      if (linha) textoResposta += `Linha digitável: ${linha}\n`;
      if (pixLink) textoResposta += `Link PIX: ${pixLink}\n`;

      textoResposta +=
        "\nSe quiser consultar novamente, envie *boleto*.";

      return res.json({
        reply: {
          message: textoResposta,
          actions: []
        }
      });
    }

    // 3) fora do fluxo de boleto
    return res.json({
      reply: {
        message:
          "Olá! Para consultar seus boletos em aberto ou vencidos, envie *boleto*.",
        actions: []
      }
    });
  } catch (err) {
    console.error("Erro no webhook:", err.message);
    return res.json({
      reply: {
        message:
          "Tive um problema ao buscar seus boletos. Tente novamente mais tarde.",
        actions: []
      }
    });
  }
});

app.listen(PORT, () => {
  console.log(`Bot de boleto ouvindo na porta ${PORT}`);
});

