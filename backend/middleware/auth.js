import jwt from "jsonwebtoken";

const authUser = async (req, res, next) => {
  const { token } = req.headers;

  if (!token) {
    return res.json({
      success: false,
      message: "NOT AUTHORIZED, LOGIN AGAIN!",
    });
  }

  try {
    const token_decode = jwt.verify(token, process.env.JWT_SECRET);
    // rider and store tokens carry a role; customer tokens do not
    if (!token_decode.id || token_decode.role) {
      return res.json({ success: false, message: "NOT AUTHORIZED, LOGIN AGAIN!" });
    }
    req.body.userId = token_decode.id;
    next();
  } catch (e) {
    console.log(e);
    res.json({ success: false, message: e.message });
  }
};

export default authUser;
