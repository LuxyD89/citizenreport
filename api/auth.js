// POST /api/auth { iin, password } -> { token, user }
const { USERS, sign, body } = require("./_lib");
module.exports = (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Метод не поддерживается" });
  const { iin, password } = body(req);
  if (!/^\d{12}$/.test(String(iin || ""))) return res.status(400).json({ error: "ИИН должен состоять ровно из 12 цифр" });
  const u = USERS[iin];
  if (!u || u.pw !== password) return res.status(401).json({ error: "Неверный ИИН или пароль" });
  const user = { iin, role: u.role, name: u.name };
  res.status(200).json({ token: sign(user), user });
};
