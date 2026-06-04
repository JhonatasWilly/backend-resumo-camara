import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import OpenAI from "openai";
import multer from "multer";
import fs from "fs";
import path from "path";
import { createRequire } from "module";

import admin from "firebase-admin";
const require = createRequire(import.meta.url);
const serviceAccount = require("./serviceAccountKey.json");

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// Inicializa Firebase Admin
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

// Inicializa OpenAI
const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});


// Configuração para upload temporário de áudio
const pastaUploads = path.join(process.cwd(), "uploads");

if (!fs.existsSync(pastaUploads)) {
  fs.mkdirSync(pastaUploads, { recursive: true });
}

const formatosAudioPermitidos = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/mpga",
  "audio/m4a",
  "audio/wav",
  "audio/wave",
  "audio/webm",
  "audio/ogg",
  "video/mp4",
]);

const uploadAudio = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, pastaUploads),
    filename: (_req, file, cb) => {
      const extensao = path.extname(file.originalname || "audio.webm") || ".webm";
      cb(null, `audio-${Date.now()}-${Math.round(Math.random() * 1e9)}${extensao}`);
    },
  }),
  limits: {
    // A API de transcrição aceita arquivos de até 25 MB.
    fileSize: 25 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (formatosAudioPermitidos.has(file.mimetype)) {
      return cb(null, true);
    }

    return cb(new Error(`Formato de áudio não permitido: ${file.mimetype}`));
  },
});

function limparArquivoTemporario(caminhoArquivo) {
  if (!caminhoArquivo) return;

  fs.unlink(caminhoArquivo, (error) => {
    if (error) {
      console.warn("Não foi possível remover o áudio temporário:", error.message);
    }
  });
}

function extrairJsonDoTexto(texto) {
  if (!texto) return null;

  try {
    return JSON.parse(texto);
  } catch (_error) {
    const inicio = texto.indexOf("{");
    const fim = texto.lastIndexOf("}");

    if (inicio >= 0 && fim > inicio) {
      try {
        return JSON.parse(texto.slice(inicio, fim + 1));
      } catch (_erroInterno) {
        return null;
      }
    }

    return null;
  }
}

async function transcreverAudio(caminhoArquivo) {
  const transcription = await client.audio.transcriptions.create({
    file: fs.createReadStream(caminhoArquivo),
    model: process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe",
    language: "pt",
  });

  return transcription.text || "";
}

async function gerarMinutaLegislativaPorTexto({
  transcricao,
  tipoDocumento = "",
  autor = "",
  municipio = "",
  camara = "",
}) {
  const response = await client.responses.create({
    model: process.env.OPENAI_TEXT_MODEL || "gpt-4.1-mini",
    input: `
Você é um assistente legislativo especializado em redação de documentos para Câmara Municipal.

Transforme a ideia abaixo em uma minuta legislativa formal e revisável.

Dados informados:
- Tipo de documento preferido: ${tipoDocumento || "não informado"}
- Autor: ${autor || "não informado"}
- Câmara: ${camara || "não informada"}
- Município: ${municipio || "não informado"}

Ideia/transcrição do áudio:
${transcricao}

Regras obrigatórias:
1. Identifique o tipo de documento mais adequado quando o usuário não informar.
2. Use linguagem formal, clara e objetiva.
3. Não invente nomes de leis, números, datas, valores, autores ou órgãos que não foram informados.
4. Se faltar informação, use campos entre colchetes, como [NOME DO MUNICÍPIO] ou [NOME DO VEREADOR].
5. Não diga que o documento está juridicamente perfeito.
6. Aponte alertas sobre competência municipal, vício de iniciativa, criação de despesas ou necessidade de revisão jurídica quando fizer sentido.
7. Retorne somente JSON válido, sem markdown e sem texto antes ou depois.

Formato obrigatório do JSON:
{
  "tipoDocumento": "Projeto de Lei | Requerimento | Indicação | Moção | Ofício | Outro",
  "titulo": "título formal da matéria",
  "ementa": "ementa curta e formal",
  "introducao": "texto inicial quando aplicável",
  "corpo": "texto completo da minuta com artigos, parágrafos ou estrutura adequada ao tipo de documento",
  "justificativa": "justificativa formal da matéria",
  "alertas": ["alerta 1", "alerta 2"],
  "camposPendentes": ["campo pendente 1", "campo pendente 2"]
}
    `,
  });

  const textoResposta = response.output_text || "";
  const minuta = extrairJsonDoTexto(textoResposta);

  if (!minuta) {
    return {
      tipoDocumento: tipoDocumento || "Minuta legislativa",
      titulo: "Minuta gerada a partir de áudio",
      ementa: "Não foi possível estruturar a ementa automaticamente.",
      introducao: "",
      corpo: textoResposta,
      justificativa: "",
      alertas: [
        "A resposta da IA não retornou JSON válido. Revise o texto antes de protocolar.",
      ],
      camposPendentes: [],
    };
  }

  return {
    tipoDocumento: minuta.tipoDocumento || tipoDocumento || "Minuta legislativa",
    titulo: minuta.titulo || "Minuta gerada a partir de áudio",
    ementa: minuta.ementa || "",
    introducao: minuta.introducao || "",
    corpo: minuta.corpo || "",
    justificativa: minuta.justificativa || "",
    alertas: Array.isArray(minuta.alertas) ? minuta.alertas : [],
    camposPendentes: Array.isArray(minuta.camposPendentes) ? minuta.camposPendentes : [],
  };
}


// Transcreve apenas o áudio e retorna o texto
app.post(
  ["/transcrever-audio", "/api/transcrever-audio"],
  uploadAudio.single("audio"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          erro: "Envie um arquivo de áudio no campo 'audio'.",
        });
      }

      const transcricao = await transcreverAudio(req.file.path);

      return res.json({
        transcricao,
      });
    } catch (error) {
      console.error("Erro ao transcrever áudio:", error);

      return res.status(500).json({
        erro: "Erro ao transcrever áudio.",
        detalhes: error.message,
      });
    } finally {
      limparArquivoTemporario(req.file?.path);
    }
  }
);

// Recebe áudio ou transcrição e gera uma minuta legislativa estruturada
app.post(
  ["/gerar-projeto-por-audio", "/api/gerar-projeto-por-audio"],
  uploadAudio.single("audio"),
  async (req, res) => {
    try {
      const transcricaoManual = String(req.body?.transcricao || "").trim();
      let transcricao = transcricaoManual;

      if (req.file) {
        transcricao = await transcreverAudio(req.file.path);
      }

      if (!transcricao) {
        return res.status(400).json({
          erro: "Envie um áudio no campo 'audio' ou uma transcrição no campo 'transcricao'.",
        });
      }

      const minuta = await gerarMinutaLegislativaPorTexto({
        transcricao,
        tipoDocumento: req.body?.tipoDocumento,
        autor: req.body?.autor,
        municipio: req.body?.municipio,
        camara: req.body?.camara,
      });

      return res.json({
        transcricao,
        ...minuta,
        minuta,
      });
    } catch (error) {
      console.error("Erro ao gerar projeto por áudio:", error);

      return res.status(500).json({
        erro: "Erro ao gerar projeto por áudio.",
        detalhes: error.message,
      });
    } finally {
      limparArquivoTemporario(req.file?.path);
    }
  }
);

// Rota inicial
app.get("/", (req, res) => {
  res.json({
    mensagem: "Backend de resumo funcionando!",
  });
});

// Mostra qual projeto Firebase o backend está usando
app.get("/debug-firebase", (req, res) => {
  res.json({
    projectId: serviceAccount.project_id,
    clientEmail: serviceAccount.client_email,
  });
});

// Lista projetos para debug
app.get("/debug-projetos", async (req, res) => {
  try {
    const snapshot = await db.collection("projetos").limit(20).get();

    const projetos = [];

    snapshot.forEach((doc) => {
      const dados = doc.data();

      projetos.push({
        id: doc.id,
        titulo: dados.titulo || dados.documento?.titulo || null,

        sessaoIdRaiz: dados.sessaoId ?? null,
        sessaoIdRaizTipo: typeof dados.sessaoId,
        sessaoIdRaizTamanho: dados.sessaoId ? dados.sessaoId.length : 0,

        sessaoIdDocumento: dados.documento?.sessaoId ?? null,
        sessaoIdDocumentoTipo: typeof dados.documento?.sessaoId,
        sessaoIdDocumentoTamanho: dados.documento?.sessaoId
          ? dados.documento.sessaoId.length
          : 0,

        numeroSessao: dados.numeroSessao ?? null,
        sessaoDescricao: dados.sessaoDescricao ?? null,

        campos: Object.keys(dados),
      });
    });

    res.json({
      quantidade: projetos.length,
      projetos,
    });
  } catch (error) {
    console.error("Erro no debug de projetos:", error);

    res.status(500).json({
      erro: "Erro ao listar projetos.",
      detalhes: error.message,
    });
  }
});

// Rota para resumir um projeto enviado manualmente
app.post("/resumir-projeto", async (req, res) => {
  try {
    const { titulo, texto } = req.body;

    if (!texto) {
      return res.status(400).json({
        erro: "O campo texto é obrigatório.",
      });
    }

    const response = await client.responses.create({
        model: "gpt-4.1-mini",
        input: `
      Você é um assistente especializado em documentos legislativos municipais.
      
      Gere um resumo formal das matérias da sessão abaixo.
      
      Sessão:
      ${materias[0]?.sessaoDescricao || sessaoId}
      
      Quantidade de matérias:
      ${materias.length}
      
      Formato obrigatório da resposta:
      
      RESUMO DA SESSÃO
      
      1. Identificação da sessão
      Escreva a identificação da sessão de forma clara.
      
      2. Quantidade de matérias analisadas
      Informe a quantidade de matérias analisadas.
      
      3. Matérias analisadas
      Liste cada matéria no seguinte formato:
      - Tipo e número: título da matéria. Autor: nome do autor. Resumo: resumo curto da matéria.
      
      4. Principais assuntos tratados
      Liste os principais temas em tópicos.
      
      5. Síntese geral
      Escreva uma síntese final em um parágrafo objetivo.
      
      Regras:
      - Use linguagem formal, clara e objetiva.
      - Não invente informações que não estejam nos textos.
      - Não use termos excessivamente técnicos.
      - Se alguma matéria estiver sem texto suficiente, informe isso.
      - Organize a resposta com títulos e tópicos para facilitar a leitura.
      
      Matérias:
      ${textoConsolidado}
        `,
      });

    res.json({
      resumo: response.output_text,
    });
  } catch (error) {
    console.error("Erro ao gerar resumo:", error);

    res.status(500).json({
      erro: "Erro ao gerar resumo.",
      detalhes: error.message,
    });
  }
});

// Testa se o backend encontra documentos da sessão no Firestore
app.get("/teste-firestore-sessao", async (req, res) => {
  try {
    const sessaoId = String(req.query.sessaoId || "").trim();

    if (!sessaoId) {
      return res.status(400).json({
        erro: "Informe o sessaoId. Exemplo: /teste-firestore-sessao?sessaoId=12-2026",
      });
    }

    // Correção: sessaoId está dentro do objeto documento
    const snapshot = await db
      .collection("projetos")
      .where("documento.sessaoId", "==", sessaoId)
      .get();

    const documentos = [];

    snapshot.forEach((doc) => {
      documentos.push({
        id: doc.id,
        ...doc.data(),
      });
    });

    res.json({
      sessaoId,
      quantidade: documentos.length,
      documentos,
    });
  } catch (error) {
    console.error("Erro ao testar Firestore:", error);

    res.status(500).json({
      erro: "Erro ao consultar Firestore.",
      detalhes: error.message,
    });
  }
});

// Rota principal: gera resumo das matérias de uma sessão
app.get("/resumo-materias-sessao", async (req, res) => {
  try {
    const sessaoId = String(req.query.sessaoId || "").trim();

    if (!sessaoId) {
      return res.status(400).json({
        erro: "Informe o sessaoId. Exemplo: /resumo-materias-sessao?sessaoId=12-2026",
      });
    }

    // Correção: sessaoId está dentro do objeto documento
    const snapshot = await db
      .collection("projetos")
      .where("documento.sessaoId", "==", sessaoId)
      .get();

    if (snapshot.empty) {
      return res.json({
        sessaoId,
        quantidade: 0,
        materias: [],
        resumo: "Nenhuma matéria encontrada para esta sessão.",
      });
    }

    const materias = [];

    snapshot.forEach((doc) => {
      const dados = doc.data();

      materias.push({
        id: doc.id,

        titulo:
          dados.titulo ||
          dados.documento?.titulo ||
          "Sem título",

        tipo:
          dados.tipo ||
          dados.documento?.tipo ||
          "Não informado",

        numero:
          dados.numero ||
          dados.documento?.numero ||
          "Sem número",

        autor:
          dados.autorNome ||
          dados.autor ||
          dados.usuarioNome ||
          dados.vereadorNome ||
          "Não informado",

        sessaoId:
          dados.sessaoId ||
          dados.documento?.sessaoId ||
          "",

        sessaoDescricao:
          dados.sessaoDescricao ||
          dados.numeroSessao ||
          dados.documento?.sessaoDescricao ||
          dados.documento?.numeroSessao ||
          sessaoId,

        texto:
          dados.textoCompleto ||
          dados.texto ||
          dados.conteudo ||
          dados.documento?.corpo ||
          dados.documento?.texto ||
          "",
      });
    });

    const textoConsolidado = materias
      .map((materia, index) => {
        return `
MATÉRIA ${index + 1}

Tipo: ${materia.tipo}
Número: ${materia.numero}
Título: ${materia.titulo}
Autor: ${materia.autor}

Texto:
${materia.texto}
        `;
      })
      .join("\n\n-------------------------\n\n");

    const response = await client.responses.create({
      model: "gpt-4.1-mini",
      input: `
Você é um assistente especializado em documentos legislativos municipais.

Gere um resumo formal das matérias da sessão abaixo.

Sessão:
${materias[0]?.sessaoDescricao || sessaoId}

Quantidade de matérias:
${materias.length}

O resumo deve conter:
1. Identificação da sessão
2. Quantidade de matérias analisadas
3. Lista resumida das matérias
4. Principais assuntos tratados
5. Síntese geral da sessão

Use linguagem clara, formal e objetiva.
Não invente informações que não estejam nos textos.
Se alguma matéria estiver sem texto, apenas informe que ela não possui conteúdo suficiente para análise.

Matérias:
${textoConsolidado}
      `,
    });

    res.json({
      sessaoId,
      sessaoDescricao: materias[0]?.sessaoDescricao || sessaoId,
      quantidade: materias.length,
      materias: materias.map((m) => ({
        id: m.id,
        tipo: m.tipo,
        numero: m.numero,
        titulo: m.titulo,
        autor: m.autor,
      })),
      resumo: response.output_text,
    });
  } catch (error) {
    console.error("Erro ao gerar resumo da sessão:", error);

    res.status(500).json({
      erro: "Erro ao gerar resumo da sessão.",
      detalhes: error.message,
    });
  }
});

// Rota antiga: resumo por data
app.get("/resumo-materias-dia", async (req, res) => {
  try {
    const data = String(req.query.data || "").trim();

    if (!data) {
      return res.status(400).json({
        erro: "Informe a data no formato YYYY-MM-DD. Exemplo: /resumo-materias-dia?data=2026-05-17",
      });
    }

    const snapshot = await db
      .collection("projetos")
      .where("data", "==", data)
      .get();

    if (snapshot.empty) {
      return res.json({
        data,
        quantidade: 0,
        materias: [],
        resumo: "Nenhuma matéria encontrada para esta data.",
      });
    }

    const materias = [];

    snapshot.forEach((doc) => {
      const dados = doc.data();

      materias.push({
        id: doc.id,

        titulo:
          dados.titulo ||
          dados.documento?.titulo ||
          "Sem título",

        tipo:
          dados.tipo ||
          dados.documento?.tipo ||
          "Não informado",

        autor:
          dados.autorNome ||
          dados.autor ||
          dados.usuarioNome ||
          "Não informado",

        texto:
          dados.textoCompleto ||
          dados.texto ||
          dados.conteudo ||
          dados.documento?.corpo ||
          dados.documento?.texto ||
          "",
      });
    });

    const textoConsolidado = materias
      .map((materia, index) => {
        return `
MATÉRIA ${index + 1}

Título: ${materia.titulo}
Tipo: ${materia.tipo}
Autor: ${materia.autor}

Texto:
${materia.texto}
        `;
      })
      .join("\n\n-------------------------\n\n");

    const response = await client.responses.create({
      model: "gpt-4.1-mini",
      input: `
Você é um assistente especializado em documentos legislativos municipais.

Com base nas matérias legislativas cadastradas abaixo, gere um resumo das matérias do dia.

Data:
${data}

Quantidade de matérias:
${materias.length}

O resumo deve conter:
1. Quantidade de matérias analisadas
2. Lista resumida das matérias
3. Principais assuntos tratados
4. Síntese geral do dia
5. Linguagem formal, clara e objetiva

Matérias cadastradas:
${textoConsolidado}
      `,
    });

    res.json({
      data,
      quantidade: materias.length,
      materias: materias.map((m) => ({
        id: m.id,
        titulo: m.titulo,
        tipo: m.tipo,
        autor: m.autor,
      })),
      resumo: response.output_text,
    });
  } catch (error) {
    console.error("Erro ao gerar resumo das matérias do dia:", error);

    res.status(500).json({
      erro: "Erro ao gerar resumo das matérias do dia.",
      detalhes: error.message,
    });
  }
});


// Tratamento centralizado de erros de upload
app.use((error, _req, res, next) => {
  if (!error) return next();

  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      erro: "Erro no upload do áudio.",
      detalhes:
        error.code === "LIMIT_FILE_SIZE"
          ? "O arquivo de áudio excede o limite de 25 MB."
          : error.message,
    });
  }

  if (error.message?.startsWith("Formato de áudio não permitido")) {
    return res.status(400).json({
      erro: "Formato de áudio não permitido.",
      detalhes: error.message,
    });
  }

  return next(error);
});

const PORT = process.env.PORT || 3001;

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});