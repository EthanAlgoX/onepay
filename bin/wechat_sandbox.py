"""Local-only WeChat Pay APIv2 acceptance tool. No OnePay ledger or live endpoints."""

import argparse
import hashlib
import hmac
import http.client
import ipaddress
import os
import re
import secrets
import ssl
import sys
from xml.etree import ElementTree as XML

HOST = "api.mch.weixin.qq.com"
KEY = "/xdc/apiv2getsignkey/sign/getsignkey"
PAY = "/xdc/apiv2sandbox/pay/micropay"
QUERY = "/xdc/apiv2sandbox/pay/orderquery"
LIMIT = 32768
# Example value from WeChat Pay's APIv2 MICROPAY documentation, never a buyer's code.
EXAMPLE_CODE = "120061098828009406"


class SandboxError(Exception):
    """Only constant, non-sensitive messages may be displayed by this CLI."""


def signature(fields, secret):
    # APIv2's default wire protocol. Do not use it for application passwords.
    params = [k + "=" + fields[k] for k in sorted(fields) if k != "sign" and fields[k]]
    material = "&".join(params) + "&key=" + secret
    return hashlib.md5(material.encode("utf-8")).hexdigest().upper()


def serialize(fields, secret):
    xml = XML.Element("xml")
    for key, value in {**fields, "sign": signature(fields, secret)}.items():
        XML.SubElement(xml, key).text = value
    return XML.tostring(xml, encoding="utf-8")


def parse(data):
    if len(data) > LIMIT:
        raise SandboxError("仿真应答过大。")
    try:
        text = data.decode("utf-8-sig")
        if re.search(r"<!\s*(?:DOCTYPE|ENTITY)|\x00", text, re.I):
            raise SandboxError("拒绝包含外部声明的 XML。")
        xml = XML.fromstring(text)
    except (UnicodeError, XML.ParseError, ValueError):
        raise SandboxError("无法解析微信仿真应答。") from None
    if xml.tag != "xml" or xml.attrib or (xml.text or "").strip():
        raise SandboxError("仿真应答根节点不正确。")
    fields = {}
    for field in xml:
        if (field.tag in fields or field.attrib or len(field) or (field.tail or "").strip()
                or not re.fullmatch(r"[a-zA-Z0-9_]{1,64}", field.tag)):
            raise SandboxError("拒绝重复字段或嵌套字段。")
        fields[field.tag] = field.text or ""
    return fields


def post(path, body, *, negative=False):
    if path not in (KEY, PAY, QUERY) or (negative and path == KEY):
        raise SandboxError("只允许访问指定微信仿真接口。")
    headers = {"Content-Type": "text/xml; charset=utf-8"}
    if negative:
        headers["Wechatpay-Negative-Test"] = "MICROPAY_USERPAYING"
    # Fixed host, HTTPS verification and no redirect handling. No automatic retries.
    conn = http.client.HTTPSConnection(HOST, timeout=12, context=ssl.create_default_context())
    try:
        conn.request("POST", path, body, headers)
        response = conn.getresponse()
        if response.status != 200:
            raise SandboxError("仿真服务未返回成功的 HTTP 应答，已停止。")
        return parse(response.read(LIMIT + 1))
    except (OSError, http.client.HTTPException):
        raise SandboxError("无法连接微信仿真服务，请检查网络。") from None
    finally:
        conn.close()


def config(env):
    mch, app, secret = (env.get("ONEPAY_WECHAT_" + part, "") for part in
                        ("MCH_ID", "APP_ID", "API_V2_KEY"))
    if not (re.fullmatch(r"[0-9]{6,32}", mch) and re.fullmatch(r"wx[0-9a-zA-Z]{16}", app)
            and re.fullmatch(r"[a-zA-Z0-9]{32}", secret)):
        raise SandboxError("请在本机环境配置微信商户号、关联的 AppID 和 32 位 APIv2 密钥。")
    return mch, app, secret


def accepted(response, mch, app, key):
    if response.get("return_code") != "SUCCESS":
        raise SandboxError("仿真请求未通过，核对商户配置。")
    supplied = response.get("sign", "")
    if (not re.fullmatch(r"[A-F0-9]{32}", supplied)
            or response.get("sign_type", "MD5") != "MD5"
            or not hmac.compare_digest(supplied, signature(response, key))):
        raise SandboxError("仿真应答签名无效。")
    if response.get("mch_id") != mch or response.get("appid") != app:
        raise SandboxError("仿真应答与商户或应用不符。")


def order_matches(result, order):
    if (result.get("out_trade_no") != order or result.get("total_fee") != "1"
            or result.get("trade_type") != "MICROPAY"
            or result.get("fee_type", "CNY") != "CNY"):
        raise SandboxError("仿真订单号、支付方式、币种或金额不匹配。")


def run(env, mode, *, previous=None, negative=False, report=print):
    mch, app, secret = config(env)
    if mode == "check":
        return "本机配置格式通过。未联网，未验证商户权限。"
    if mode not in ("probe", "sandbox") or (mode == "probe" and (previous or negative)):
        raise SandboxError("操作无效。")
    if previous is not None and not re.fullmatch(r"OPTEST[0-9A-F]{24}", previous):
        raise SandboxError("仅能复查此工具生成的仿真订单。")
    if mode == "sandbox" and not previous:
        try:
            ip = str(ipaddress.ip_address(env.get("ONEPAY_WECHAT_CLIENT_IP", "")))
        except ValueError:
            raise SandboxError("请用 ONEPAY_WECHAT_CLIENT_IP 设置调用仿真接口的机器 IP。") from None

    def request(path, extra, key):
        fields = dict(mch_id=mch, nonce_str=secrets.token_hex(16), **extra)
        return post(path, serialize(fields, key), negative=negative and path != KEY)

    response = request(KEY, {}, secret)
    key = response.get("sandbox_signkey", "")
    if (response.get("return_code") != "SUCCESS" or response.get("mch_id") != mch
            or not re.fullmatch(r"[a-zA-Z0-9]{1,32}", key)):
        raise SandboxError("未取得匹配的沙箱密钥。请核对 APIv2 配置和仿真权限。")
    if mode == "probe":
        return "已取得微信仿真密钥。未发起付款码测试。"

    order = previous or "OPTEST" + secrets.token_hex(12).upper()
    report("仿真订单号 " + order)
    base = dict(appid=app, out_trade_no=order)
    payment_id = None
    pending_received = False
    if not previous:
        try:
            paid = request(PAY, dict(**base, body="OnePay sandbox", total_fee="1",
                                     spbill_create_ip=ip, auth_code=EXAMPLE_CODE), key)
        except SandboxError:
            # A transport failure may follow a successful write. Only query this order.
            report("提交结果未知，仅按原订单号查单。")
        else:
            accepted(paid, mch, app, key)
            if paid.get("result_code") == "SUCCESS":
                order_matches(paid, order)
                payment_id = paid.get("transaction_id")
                if not payment_id or negative:
                    raise SandboxError("付款码仿真结果与所选用例不符。")
            elif paid.get("result_code") != "FAIL" or (negative and paid.get("err_code") != "USERPAYING"):
                raise SandboxError("付款码仿真未返回预期结果。")
            else:
                pending_received = paid.get("err_code") == "USERPAYING"

    result = request(QUERY, base, key)
    accepted(result, mch, app, key)
    if result.get("result_code") != "SUCCESS":
        raise SandboxError("未查到有效的仿真交易。请使用原订单号复查。")
    order_matches(result, order)
    if negative:
        if not previous and not pending_received:
            raise SandboxError("未确认付款码接口返回 USERPAYING，本次用例未通过。")
        state = result.get("trade_state")
        if state not in ("USERPAYING", "NOTPAY", "SUCCESS", "CLOSED", "REVOKED", "PAYERROR"):
            raise SandboxError("异常用例返回未知交易状态。")
        label = "异常用例复查" if previous else "付款码接口已返回 USERPAYING"
        return label + "，查单状态为 " + state + "，未发放额度。"
    if (result.get("trade_state") != "SUCCESS" or not result.get("transaction_id")
            or (payment_id and payment_id != result["transaction_id"])):
        raise SandboxError("查单未确认成功或交易编号不一致，不得视为支付成功。")
    return "微信付款码仿真查单成功，模拟金额 1 分。未写入 OnePay 账本。"


def main():
    parser = argparse.ArgumentParser(description="微信付款码验收。默认只离线检查配置。", allow_abbrev=False)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--probe", action="store_true", help="仅请求仿真密钥")
    group.add_argument("--sandbox", action="store_true", help="执行官方付款码仿真用例")
    parser.add_argument("--userpaying", action="store_true", help="测试支付中异常用例")
    parser.add_argument("--query", help="只查本工具的仿真订单号，不再次提交")
    opts = parser.parse_args()
    if (opts.userpaying or opts.query is not None) and not opts.sandbox:
        parser.error("查单与异常用例需要 --sandbox")
    if opts.query == "":
        parser.error("仿真订单号不能为空")
    try:
        mode = "sandbox" if opts.sandbox else "probe" if opts.probe else "check"
        print(run(os.environ, mode, previous=opts.query, negative=opts.userpaying))
    except SandboxError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
