(function () {
  const messages = {
    invalid_arcade_image: "机厅图片格式不支持或文件过大，请选择 2MB 以内的 PNG、JPG、WebP 或 GIF 图片。",
    bad_destination: "目的地坐标无效，请重新选择机厅。",
    route_failed: "路线规划失败，请稍后重试。",
    route_rate_limited_cooldown: "路线请求太频繁，请稍后再试。",
    route_rate_limited_hour: "路线请求次数已达上限，请稍后再试。",
    login_required: "请先登录后再操作。",
    not_logged_in: "登录状态已失效，请重新登录。",
    bad_csrf: "页面已过期，请刷新后重试。",
    bad_credentials: "账号或密码不正确。",
    too_many_attempts: "登录尝试次数过多，请稍后再试。",
    invalid_username: "用户名格式不正确，请使用 3-32 位字母、数字、下划线或短横线。",
    invalid_password: "密码长度应为 8-128 位。",
    user_exists: "该用户名已经存在。",
    email_used: "该邮箱已经被使用。",
    qq_email_required: "请使用有效的 QQ 邮箱。",
    bad_email_code: "邮箱验证码不正确或已过期。",
    email_rate_limited: "验证码发送次数过多，请稍后再试。",
    reserved_username: "该用户名是系统保留账号，不能使用。",
    invalid_card_update: "请输入有效的人数和更新类型。",
    qq_id_not_configured: "当前账号尚未绑定 QQ 号，无法提交人数更新。",
    maij_group_id_not_configured: "服务器尚未配置 MaiJ QQ 群号。",
    maij_token_not_configured: "服务器尚未配置 MaiJ Token，请联系维护者。",
    card_query_cooldown: "当前机厅仍在查询冷却中，请稍后再试。",
    all_card_query_cooldown: "全量人数查询仍在冷却中，请稍后再试。",
    card_query_failed: "MaiJ 人数查询失败，请稍后重试。",
    card_sync_failed: "MaiJ 没有返回可同步的机厅，请检查城市、接口或 Token。",
    card_update_failed: "MaiJ 拒绝了人数更新，请检查 QQ 号、群号和更新内容。",
    card_update_not_configured: "人数更新所需的 QQ 号或群号尚未配置。",
    comment_rate_limited: "评论提交太频繁，请稍后再试。",
    comment_rejected: "评论内容未通过审核，请修改后重试。",
    unsafe_comment: "评论内容包含不安全内容，请修改后重试。",
    invalid_comment: "评论内容不符合要求。",
    arcade_not_found: "找不到对应的机厅。",
    arcade_card_not_supported: "该地点不是机厅，不支持查询或更新 MaiJ 人数。",
    admin_required: "你没有管理员权限。",
    contributor_required: "你没有维护者权限。",
    protected_maintainer: "维护者账号不能删除。",
    cannot_delete_self: "不能删除当前登录账号。",
    bad_or_used_email: "邮箱格式不正确或已经被使用。",
    user_not_found: "找不到对应用户。",
    invalid_json: "提交的数据格式不正确。",
    invalid_json_shape: "提交的数据结构不正确。",
    invalid_arcade: "机厅信息不完整或格式不正确。",
    invalid_base_point: "基准点信息不完整或坐标格式不正确。",
    duplicate_base_point_id: "基准点编号重复，请更换编号。",
    longhe_base_point_required: "龙河校区基准点不能删除。",
    one_default_base_point_required: "请保留且只设置一个默认基准点。",
    invalid_encoding: "文本编码异常，请重新输入。",
    duplicate_maij_place_id: "多家机厅使用了同一 MaiJ 编号，请核对 JSON 数据。",
    duplicate_arcade_id: "机厅数据存在重复编号。",
    not_found: "请求的内容不存在。",
    weather_not_configured: "天气服务尚未配置百度地图 AK。",
    weather_failed: "天气查询失败，请稍后重试。",
    invalid_announcement: "公告标题和内容不能为空。",
    smtp_not_configured: "邮件服务尚未配置。",
    smtp_failed: "邮件服务器拒绝了请求，请检查邮箱设置。",
    smtp_auth_failed: "QQ 邮箱认证失败，请检查 SMTP 服务和授权码。",
    smtp_sender_rejected: "发件邮箱被服务器拒绝，请确认发件邮箱与登录邮箱一致。",
    smtp_timeout: "连接邮件服务器超时，请检查 SMTP 地址和端口。",
    register_code_failed: "验证码发送失败，请稍后重试。",
    root_must_be_array: "JSON 根节点必须是数组。"
  };

  function humanizeApiError(code, payload = {}) {
    if (payload.message && typeof payload.message === "string") return payload.message;
    if (Number(payload.retryAfter) > 0 && (code === "card_query_cooldown" || code === "all_card_query_cooldown")) {
      const seconds = Number(payload.retryAfter);
      const time = seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
      return code === "all_card_query_cooldown"
        ? `全量人数查询仍在冷却中，请 ${time} 后再试。`
        : `当前机厅查询仍在冷却中，请 ${time} 后再试。`;
    }
    if (messages[code]) return messages[code];
    if (typeof code === "string" && /timeout|ETIMEDOUT/i.test(code)) return messages.smtp_timeout;
    if (typeof code === "string" && /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|ECONNRESET/i.test(code)) {
      return "无法连接服务，请检查网络或服务器状态。";
    }
    if (typeof code === "string" && /[\u3400-\u9fff]/.test(code)) return code;
    return "请求失败，请稍后重试。";
  }

  window.humanizeApiError = humanizeApiError;
})();
