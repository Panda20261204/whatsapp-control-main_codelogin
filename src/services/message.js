// message.js - 修改所有方法返回统一格式
const redisStorage = require("../services/redisStorage");
const { getConnection } = require("./baileys/connect"); // 移除 markChatAsRead
const { msg } = require("../utils/logger");
const logger = msg;

const { Buffer } = require("node:buffer");
const { delay } = require("../utils/common");
let sendButtons = null;
try {
  ({ sendButtons } = require("malvin-btns"));
} catch (error) {
  logger?.warn?.("malvin-btns 未安装，按钮消息功能不可用");
}
const { fileTypeFromBuffer } = require("file-type");
const axios = require("axios");
function normalizeJid(jid) {
  if (!jid) return jid;

  // 已经有 @ 了，直接返回（群ID或个人ID都包含 @）
  if (jid.includes("@")) return jid;

  // 纯数字 → 私聊
  return `${jid}@s.whatsapp.net`;
}

class MessageService {
  /**
   * Delete a message
   */
  async deleteMessage(sock, jid, msgId) {
    let response = await sock.chatModify({ clear: { messages: [{ id: msgId, fromMe: true }] } }, jid, []);
    logger.info("response:", response);
    return response;
  }

  /**
   * Send link message (wrapper)
   */
  async SendLinkMessage(account, data) {
    try {
      data.accountId = account;
      const sock = await getConnection(account);
      if (!sock) {
        return { code: 500, message: "cant connect to whatsapp", data: null };
      }
      const result = await this.SendButtonMessage(data);
      return result;
    } catch (e) {
      logger.info(e);
      return { code: 500, message: e.message, data: null };
    }
  }

  /**
   * Send message with typing indicator
   */
  async sendMessageWTyping(sock, jid, msg, DeleteForMe = false) {
    const targetJid = normalizeJid(jid);
    // await sock.presenceSubscribe(targetJid);
    // await delay(500);
    // await sock.sendPresenceUpdate("composing", targetJid);
    // await delay(500);
    let response = await sock.sendMessage(targetJid, msg);
    logger.info("response:", response);
    if (DeleteForMe) {
      this.deleteMessage(sock, jid, response.key.id);
    }
    return response;
  }

  /**
   * Send text message - 统一返回格式
   */
  async SendTextMsg(idorphone, body) {
    try {
      const To = body.To || body.to;
      const Text = body.Text || body.text;
      const DeleteForMe = body.DeleteForMe || false;

      const sock = await getConnection(idorphone);
      if (!sock) {
        return { code: 500, message: "cant connect to whatsapp", data: { to: To } };
      }
      let response = await this.sendMessageWTyping(sock, To, {
        text: Text,
        ...(DeleteForMe ? { deleteForMe: DeleteForMe } : {}),
      });
      return {
        code: 200,
        message: "success",
        data: {
          to: To,
          messageId: response.key.id,
        },
      };
    } catch (error) {
      logger.info("SendTextMsg error:", error);
      const to = body?.To || body?.to || "";
      return { code: 500, message: error.message, data: { to: to } };
    }
  }

  // src/services/message.js

  // src/services/message.js

  async SendImageMsg(idorphone, data) {
    try {
      const { To, ImageUrl, Base64Content, Caption, DeleteForMe } = data;

      if (!To) {
        return { code: 400, message: "To is required", data: null };
      }

      const sock = await getConnection(idorphone);
      if (!sock) {
        return { code: 500, message: "cant connect to whatsapp", data: { to: To } };
      }

      // ========== 构建图片消息 ==========
      let image;
      if (ImageUrl) {
        // 方式1：云控传 URL（推荐）
        image = { url: ImageUrl };
      } else if (Base64Content) {
        // 方式2：云控传 Base64（兼容旧方式）
        image = Buffer.from(Base64Content, "base64");
      } else {
        return { code: 400, message: "ImageUrl or Base64Content is required", data: null };
      }

      const targetJid = normalizeJid(To);
      // await sock.presenceSubscribe(targetJid);
      // await delay(500);
      // await sock.sendPresenceUpdate("composing", targetJid);
      // await delay(500);

      const response = await sock.sendMessage(targetJid, {
        image: image,
        caption: Caption || "",
      });

      logger.info(`[SendImageMsg] 图片发送成功: ${targetJid}`);

      return {
        code: 200,
        message: "success",
        data: {
          to: To,
          messageId: response.key.id,
        },
      };
    } catch (error) {
      logger.error(`[SendImageMsg] 发送图片失败:`, error);
      const to = data?.To || "";
      return { code: 500, message: error.message, data: { to: to } };
    }
  }

  // src/services/message.js
  async SendVideoMsg(idorphone, data) {
    // WhatsApp 协议不支持通过 Baileys 直接发送视频，明确返回不支持
    return {
      code: 501,
      message: "video message is not supported by WhatsApp protocol",
      data: { to: data?.To || data?.to || "" },
    };
  }

  /**
   * Send message (generic) - 统一返回格式
   */
  async sendMessage(body) {
    try {
      const { accountId, to, content, type } = body;
      const sock = await getConnection(accountId);
      if (!sock) {
        return { code: 500, message: "cant get account info", data: null };
      }
      let toid = normalizeJid(to);
      sock.lastActiveTime = new Date();

      let response;
      if (type == "text") {
        response = await this.sendMessageWTyping(sock, toid, { text: content });
      } else if (type == "image") {
        return await this.SendImageMsg(accountId, {
          To: to,
          ImageUrl: body.mediaUrl,
          Caption: body.caption,
        });
      } else if (type == "pic") {
        let base64mediadata = body.base64mediacontent;
        if (!base64mediadata) {
          return { code: 500, message: "base64mediadata is required", data: null };
        }
        const media = Buffer.from(base64mediadata, "base64");
        response = await sock.sendMessage(toid, {
          image: media,
          caption: content,
        });
      } else if (type == "video") {
        // TODO: implement video
        return { code: 500, message: "video not implemented", data: null };
      } else if (type == "audio") {
        return { code: 500, message: "audio not implemented", data: null };
      } else if (type == "document") {
        return { code: 500, message: "document not implemented", data: null };
      }

      if (!response) {
        return { code: 400, message: `unsupported message type: ${type}`, data: null };
      }

      logger.info("sendok! ", toid);
      return {
        code: 200,
        message: "success",
        data: {
          to: to,
          messageId: response?.key?.id || null,
        },
      };
    } catch (error) {
      return { code: 500, message: error.message, data: null };
    }
  }

  async sendLinkMessage(body) {
    try {
      const result = await this.SendButtonMessage(body);
      return result;
    } catch (error) {
      return { code: 500, message: error.message, data: null };
    }
  }

  /**
   * 统一的按钮消息发送核心 (使用 malvin-btns) - 统一返回格式
   */
  async SendButtonMessage(params) {
    if (!sendButtons) {
      return { code: 501, message: "button messages are unavailable: malvin-btns is not installed", data: null };
    }

    const { accountId, to, title, body, footer, imageUrl, buttons } = params;
    const sock = await getConnection(accountId);
    if (!sock) {
      return { code: 500, message: "cant get account info", data: null };
    }

    let toid = normalizeJid(to);
    try {
      const formattedButtons = buttons.map((btn) => {
        if (btn.name && btn.buttonParamsJson) {
          return btn;
        }
        if (btn.url) {
          return {
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
              display_text: btn.display_text || "访问链接",
              url: btn.url,
            }),
          };
        }
        if (btn.phoneNumber) {
          return {
            name: "cta_call",
            buttonParamsJson: JSON.stringify({
              display_text: btn.display_text || "拨打电话",
              phone_number: btn.phoneNumber,
            }),
          };
        }
        return {
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({
            display_text: btn.display_text || "按钮",
            id: btn.id || `btn_${Date.now()}`,
          }),
        };
      });

      const buttonParams = {
        title: title || "",
        text: body || "",
        footer: footer || "",
        buttons: formattedButtons,
      };

      if (imageUrl) {
        buttonParams.image = { url: imageUrl };
      }

      let response = await sendButtons(sock, toid, buttonParams);

      return {
        code: 200,
        message: "success",
        data: {
          to: to,
          messageId: response.key.id,
        },
      };
    } catch (error) {
      logger.error("SendButtonMessage toid: ", toid, " error: ", error);
      return {
        code: 500,
        message: error.message || String(error),
        data: { to: toid },
      };
    }
  }
}

module.exports = new MessageService();
